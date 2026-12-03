import { existsSync } from 'node:fs';
import path from 'node:path';

import type { PreviewState, PreviewStatus } from '../../shared/preview-protocol.ts';
import { PREVIEW_IDLE_STOP_MS, PREVIEW_LOG_TAIL_LINES, PREVIEW_LOG_TAIL_MAX } from './constants.ts';
import type { EnsurePreviewInput, PreviewController } from './contract.ts';
import { describeError } from './errors.ts';
import { buildPreviewInstructions } from './instructions.ts';
import { askKeyOf, pathKeyOf } from './kiri-compose.ts';
import type { KiriStacks, StackPlan } from './kiri-stacks.ts';
import type { Limiter } from './limiter.ts';
import type { ReadManifest } from './manifest-reader.ts';
import type { PreviewStore } from './store.ts';
import type { PreviewSurfaces } from './surfaces.ts';
import { samePath } from './worktrees.ts';

export type PreviewControllerDeps = {
  stacks: KiriStacks;
  surfaces: PreviewSurfaces;
  store: PreviewStore;
  readManifest: ReadManifest;
  limiter: Limiter;
  now: () => number;
  idleStopMs?: number;
};

type Entry = {
  key: string;
  worktree: string;
  projectRoot: string;
  ownsWorktree: boolean;
  status: PreviewStatus;
  url: string | null;
  error: string | null;
  updatedAt: number;
  lastActivityAt: number;
  plan: StackPlan | null;
  pending: Promise<PreviewState> | null;
};

const IDLE_STATUSES: ReadonlySet<PreviewStatus> = new Set(['stopped', 'error']);

const snapshot = (entry: Entry): PreviewState => ({
  worktree: entry.worktree,
  projectRoot: entry.projectRoot,
  key: entry.key,
  status: entry.status,
  url: entry.url,
  error: entry.error,
  updatedAt: entry.updatedAt,
});

const keyFor = (worktreeOrKey: string): string => (path.isAbsolute(worktreeOrKey) ? pathKeyOf(worktreeOrKey) : askKeyOf(worktreeOrKey));

export class HarnessPreviewController implements PreviewController {
  private readonly entries = new Map<string, Entry>();
  private readonly projects = new Set<string>();

  constructor(private readonly deps: PreviewControllerDeps) {}

  async restore(): Promise<void> {
    const stored = await this.deps.store.load();
    for (const project of stored.projects) this.projects.add(project);
    for (const item of stored.previews) {
      const entry = this.createEntry(item.key, item.worktree, item.projectRoot);
      entry.lastActivityAt = item.lastActivityAt;
      this.entries.set(entry.key, entry);
      const plan = await this.planFor(entry).catch(() => null);
      const running = plan ? await this.deps.stacks.isRunning(plan) : false;
      entry.status = running ? 'running' : 'stopped';
      await this.deps.surfaces.publish(snapshot(entry), entry.ownsWorktree);
    }
  }

  knownProjects(): string[] {
    return [...new Set([...this.projects, ...[...this.entries.values()].map((entry) => entry.projectRoot)])];
  }

  async addProject(projectRoot: string): Promise<void> {
    if (this.projects.has(projectRoot)) return;
    this.projects.add(projectRoot);
    await this.persist();
  }

  async ensure(input: EnsurePreviewInput): Promise<PreviewState> {
    const key = input.key ? askKeyOf(input.key) : pathKeyOf(input.worktree);
    await this.addProject(input.projectRoot);
    const entry = this.entries.get(key) ?? this.createEntry(key, input.worktree, input.projectRoot);
    this.entries.set(key, entry);
    entry.lastActivityAt = this.deps.now();
    if (entry.pending) return entry.pending;
    if (entry.status === 'running') return snapshot(entry);
    const pending = this.start(entry).finally(() => {
      entry.pending = null;
    });
    entry.pending = pending;
    return pending;
  }

  async restart(worktreeOrKey: string): Promise<PreviewState> {
    const entry = this.find(worktreeOrKey);
    if (!entry) throw new Error(`No preview is tracked for ${worktreeOrKey}`);
    await this.stop(entry.key);
    return this.ensure({ worktree: entry.worktree, projectRoot: entry.projectRoot, key: entry.key });
  }

  async stop(worktreeOrKey: string, options?: { removeVolumes?: boolean }): Promise<void> {
    const entry = this.find(worktreeOrKey);
    if (!entry) {
      if (options?.removeVolumes) await this.deps.stacks.teardownByKey(keyFor(worktreeOrKey));
      return;
    }
    await entry.pending?.catch(() => null);
    const plan = entry.plan && existsSync(entry.worktree) ? entry.plan : null;
    if (options?.removeVolumes) {
      await (plan ? this.deps.stacks.teardown(plan) : this.deps.stacks.teardownByKey(entry.key));
      this.entries.delete(entry.key);
      entry.status = 'none';
      entry.updatedAt = this.deps.now();
      if (entry.ownsWorktree) await this.deps.surfaces.clear(snapshot(entry));
      else await this.deps.surfaces.publish(snapshot(entry), false);
      await this.persist();
      return;
    }
    await (plan ? this.deps.stacks.stop(plan) : this.deps.stacks.stopByKey(entry.key));
    await this.update(entry, 'stopped', null);
  }

  get(worktreeOrKey: string): PreviewState | null {
    const entry = this.find(worktreeOrKey);
    return entry ? snapshot(entry) : null;
  }

  list(): PreviewState[] {
    return [...this.entries.values()].map(snapshot);
  }

  async logs(worktreeOrKey: string, tail = PREVIEW_LOG_TAIL_LINES): Promise<string> {
    const entry = this.find(worktreeOrKey);
    if (!entry) return '';
    const plan = entry.plan ?? (await this.planFor(entry));
    return plan ? this.deps.stacks.logs(plan, Math.min(Math.max(1, tail), PREVIEW_LOG_TAIL_MAX)) : '';
  }

  isAvailable(): Promise<boolean> {
    return this.deps.stacks.isAvailable();
  }

  async discover(worktree: string, projectRoot: string): Promise<void> {
    const existing = this.entries.get(pathKeyOf(worktree));
    if (existing) {
      if (!existing.plan) await this.planFor(existing);
      return;
    }
    const entry = this.createEntry(pathKeyOf(worktree), worktree, projectRoot);
    if (!(await this.planFor(entry))) return;
    entry.status = 'stopped';
    this.entries.set(entry.key, entry);
    await this.deps.surfaces.publish(snapshot(entry), true);
    await this.persist();
  }

  async recordActivity(worktree: string, projectRoot: string, startIfIdle: boolean): Promise<void> {
    const entry = this.entries.get(pathKeyOf(worktree));
    if (entry) {
      entry.lastActivityAt = this.deps.now();
      await this.persist();
    }
    if (!startIfIdle || (entry && !IDLE_STATUSES.has(entry.status))) return;
    await this.ensure({ worktree, projectRoot });
  }

  async sweepIdle(): Promise<string[]> {
    const idleStopMs = this.deps.idleStopMs ?? PREVIEW_IDLE_STOP_MS;
    const now = this.deps.now();
    const idle = [...this.entries.values()].filter((entry) => (
      entry.status === 'running' && !entry.pending && now - entry.lastActivityAt > idleStopMs
    ));
    for (const entry of idle) await this.stop(entry.key);
    return idle.map((entry) => entry.key);
  }

  async forget(key: string): Promise<void> {
    await this.stop(key, { removeVolumes: true });
  }

  private async start(entry: Entry): Promise<PreviewState> {
    const plan = await this.planFor(entry).catch(() => null);
    if (!plan) {
      this.entries.delete(entry.key);
      entry.status = 'none';
      if (entry.ownsWorktree) await this.deps.surfaces.clear(snapshot(entry));
      await this.persist();
      return snapshot(entry);
    }
    await this.update(entry, 'starting', null);
    const outcome = await this.deps
      .limiter(() => this.deps.stacks.start(plan))
      .catch((cause: unknown) => ({ ok: false as const, error: describeError(cause) }));
    entry.lastActivityAt = this.deps.now();
    await this.update(entry, outcome.ok ? 'running' : 'error', outcome.ok ? null : outcome.error);
    return snapshot(entry);
  }

  private async planFor(entry: Entry): Promise<StackPlan | null> {
    const read = await this.deps.readManifest(entry.worktree);
    const preview = read.manifest?.preview;
    if (!read.manifest || !preview) {
      entry.plan = null;
      entry.error = read.manifest ? null : read.error;
      return null;
    }
    const plan = await this.deps.stacks.plan({
      key: entry.key,
      worktree: entry.worktree,
      projectRoot: entry.projectRoot,
      manifest: read.manifest,
      preview,
    });
    entry.plan = plan;
    entry.url = plan.url;
    if (entry.ownsWorktree) await this.deps.surfaces.instruct(entry.worktree, buildPreviewInstructions(plan, this.deps.stacks.kiriBin));
    return plan;
  }

  private async update(entry: Entry, status: PreviewStatus, error: string | null): Promise<void> {
    entry.status = status;
    entry.error = error;
    entry.updatedAt = this.deps.now();
    await this.deps.surfaces.publish(snapshot(entry), entry.ownsWorktree);
    await this.persist();
  }

  private find(worktreeOrKey: string): Entry | null {
    const byKey = this.entries.get(worktreeOrKey);
    if (byKey) return byKey;
    if (!path.isAbsolute(worktreeOrKey)) return null;
    const derived = this.entries.get(pathKeyOf(worktreeOrKey));
    if (derived) return derived;
    return [...this.entries.values()].find((entry) => samePath(entry.worktree, worktreeOrKey)) ?? null;
  }

  private createEntry(key: string, worktree: string, projectRoot: string): Entry {
    return {
      key,
      worktree,
      projectRoot,
      ownsWorktree: key === pathKeyOf(worktree),
      status: 'stopped',
      url: null,
      error: null,
      updatedAt: this.deps.now(),
      lastActivityAt: this.deps.now(),
      plan: null,
      pending: null,
    };
  }

  private persist(): Promise<void> {
    return this.deps.store.save({
      projects: [...this.projects],
      previews: [...this.entries.values()].map((entry) => ({
        key: entry.key,
        worktree: entry.worktree,
        projectRoot: entry.projectRoot,
        status: entry.status,
        lastActivityAt: entry.lastActivityAt,
      })),
    });
  }
}
