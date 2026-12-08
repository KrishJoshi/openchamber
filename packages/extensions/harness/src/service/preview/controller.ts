import { existsSync } from 'node:fs';
import path from 'node:path';

import type { PreviewState, PreviewStatus } from '../../shared/preview-protocol.ts';
import { PREVIEW_IDLE_STOP_MS, PREVIEW_LOG_TAIL_LINES, PREVIEW_LOG_TAIL_MAX } from './constants.ts';
import type { EnsurePreviewInput, PreviewController, PreviewStackTarget } from './contract.ts';
import { describeError } from './errors.ts';
import { buildPreviewInstructions } from './instructions.ts';
import { askKeyOf, buildComposeArgs, pathKeyOf, stackProjectName } from './kiri-compose.ts';
import type { KiriStacks, StackPlan } from './kiri-stacks.ts';
import type { Limiter } from './limiter.ts';
import type { ReadManifest } from './manifest-reader.ts';
import type { PreviewStore } from './store.ts';
import type { PreviewSurfaces } from './surfaces.ts';
import { canonicalPath, samePath } from './worktrees.ts';

export type PreviewControllerDeps = {
  stacks: KiriStacks;
  surfaces: PreviewSurfaces;
  store: PreviewStore;
  readManifest: ReadManifest;
  limiter: Limiter;
  now: () => number;
  idleStopMs?: number;
  isManaged?: (worktree: string) => boolean;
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

const keyFor = (worktreeOrKey: string): string => (path.isAbsolute(worktreeOrKey) ? pathKeyOf(canonicalPath(worktreeOrKey)) : askKeyOf(worktreeOrKey));

const report = (what: string) => (cause: unknown): void => {
  console.error(`[harness] ${what} failed: ${describeError(cause)}`);
};

export class HarnessPreviewController implements PreviewController {
  private readonly entries = new Map<string, Entry>();
  private readonly projects = new Set<string>();

  constructor(private readonly deps: PreviewControllerDeps) {}

  async restore(): Promise<void> {
    const stored = await this.deps.store.load();
    for (const project of stored.projects) this.projects.add(canonicalPath(project));
    const orphaned: string[] = [];
    for (const item of stored.previews) {
      const worktree = canonicalPath(item.worktree);
      const key = item.key === pathKeyOf(item.worktree) ? pathKeyOf(worktree) : item.key;
      if (key !== item.key) orphaned.push(item.key);
      if (this.isManaged(worktree)) {
        orphaned.push(key);
        continue;
      }
      if (this.entries.has(key)) continue;
      const entry = this.createEntry(key, worktree, canonicalPath(item.projectRoot));
      entry.lastActivityAt = item.lastActivityAt;
      this.entries.set(entry.key, entry);
      const plan = await this.planFor(entry).catch(() => null);
      const running = plan ? await this.deps.stacks.isRunning(plan) : false;
      entry.status = running ? 'running' : 'stopped';
      await this.deps.surfaces.publish(snapshot(entry), entry.ownsWorktree);
    }
    if (orphaned.length > 0) {
      await this.persist();
      void this.reap(orphaned);
    }
  }

  isManaged(worktree: string): boolean {
    return this.deps.isManaged?.(worktree) ?? false;
  }

  knownProjects(): string[] {
    return [...new Set([...this.projects, ...[...this.entries.values()].map((entry) => entry.projectRoot)])];
  }

  async addProject(projectRoot: string): Promise<void> {
    const canonical = canonicalPath(projectRoot);
    if (this.projects.has(canonical)) return;
    this.projects.add(canonical);
    await this.persist();
  }

  async ensure(input: EnsurePreviewInput): Promise<PreviewState> {
    const worktree = canonicalPath(input.worktree);
    const projectRoot = canonicalPath(input.projectRoot);
    const key = input.key ? askKeyOf(input.key) : pathKeyOf(worktree);
    const entry = this.entries.get(key) ?? this.createEntry(key, worktree, projectRoot);
    this.entries.set(key, entry);
    entry.lastActivityAt = this.deps.now();
    if (entry.pending) return entry.pending;
    if (entry.status === 'running') return snapshot(entry);
    const pending = this.track(entry, this.start(entry));
    await this.addProject(projectRoot);
    return pending;
  }

  restart(worktreeOrKey: string): Promise<PreviewState> {
    const entry = this.find(worktreeOrKey);
    if (!entry) return Promise.reject(new Error(`No preview is tracked for ${worktreeOrKey}`));
    const previous = entry.pending;
    return this.track(entry, (async () => {
      await previous?.catch(() => null);
      await this.update(entry, 'starting', null);
      const plan = entry.plan && existsSync(entry.worktree) ? entry.plan : null;
      await (plan ? this.deps.stacks.stop(plan) : this.deps.stacks.stopByKey(entry.key));
      return this.start(entry);
    })());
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

  async stackTarget(worktreeOrKey: string): Promise<PreviewStackTarget | null> {
    const entry = this.find(worktreeOrKey);
    if (!entry) return null;
    const plan = entry.plan ?? (await this.planFor(entry).catch(() => null));
    const projectName = plan?.projectName ?? stackProjectName(entry.key);
    return {
      state: snapshot(entry),
      projectName,
      kiriBin: this.deps.stacks.kiriBin,
      composeArgs: plan ? buildComposeArgs(plan.target, []) : ['compose', '-p', projectName],
      cwd: plan?.target.projectDirectory ?? entry.worktree,
      env: plan?.env ?? {},
    };
  }

  isAvailable(): Promise<boolean> {
    return this.deps.stacks.isAvailable();
  }

  async discover(rawWorktree: string, rawProjectRoot: string): Promise<void> {
    const worktree = canonicalPath(rawWorktree);
    const projectRoot = canonicalPath(rawProjectRoot);
    if (this.isManaged(worktree)) return;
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

  async recordActivity(rawWorktree: string, projectRoot: string, startIfIdle: boolean): Promise<void> {
    const worktree = canonicalPath(rawWorktree);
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

  private track(entry: Entry, work: Promise<PreviewState>): Promise<PreviewState> {
    entry.status = 'starting';
    entry.error = null;
    const pending: Promise<PreviewState> = work.finally(() => {
      if (entry.pending === pending) entry.pending = null;
    });
    entry.pending = pending;
    return pending;
  }

  private async reap(keys: readonly string[]): Promise<void> {
    for (const key of new Set(keys)) await this.deps.stacks.teardownByKey(key).catch(report(`teardown of ${key}`));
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
    const read = await this.deps.readManifest(entry.worktree, entry.projectRoot);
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
      source: read.source,
      filesRoot: read.filesRoot,
      mountHarnessDir: read.mountHarnessDir,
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
    if (!path.isAbsolute(worktreeOrKey)) return this.entries.get(askKeyOf(worktreeOrKey)) ?? null;
    const derived = this.entries.get(keyFor(worktreeOrKey));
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
