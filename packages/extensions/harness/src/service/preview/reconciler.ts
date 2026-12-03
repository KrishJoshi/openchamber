import { existsSync } from 'node:fs';

import type { GuestSessionEventRequest } from '@openchamber/sdk';

import { PREVIEW_LAZY_START_EVENTS, PREVIEW_RECONCILE_INTERVAL_MS } from './constants.ts';
import type { HarnessPreviewController } from './controller.ts';
import { describeError } from './errors.ts';
import { samePath, type GitWorktrees, type WorktreeEntry } from './worktrees.ts';

const isGone = (worktree: string, projectRoot: string, listed: WorktreeEntry[] | null): boolean => {
  if (!existsSync(worktree)) return true;
  if (!listed || samePath(worktree, projectRoot)) return false;
  return !listed.some((entry) => samePath(entry.path, worktree));
};

export class PreviewReconciler {
  private running: Promise<void> | null = null;

  constructor(
    private readonly controller: HarnessPreviewController,
    private readonly worktrees: GitWorktrees,
  ) {}

  async handleSessionEvent(request: GuestSessionEventRequest): Promise<void> {
    const directory = request.event.project.directory;
    if (!directory) return;
    const resolved = await this.worktrees.resolve(directory);
    if (!resolved || this.controller.isManaged(resolved.worktree)) return;
    await this.controller.addProject(resolved.projectRoot);
    const startIfIdle = resolved.linked && PREVIEW_LAZY_START_EVENTS.has(request.event.type);
    await this.controller.recordActivity(resolved.worktree, resolved.projectRoot, startIfIdle);
  }

  reconcile(): Promise<void> {
    this.running ??= this.reconcileOnce().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  startLoop(intervalMs = PREVIEW_RECONCILE_INTERVAL_MS): () => void {
    const tick = (): void => {
      void this.reconcile().catch((cause: unknown) => console.error(`[harness] preview reconcile failed: ${describeError(cause)}`));
    };
    tick();
    const timer = setInterval(tick, intervalMs);
    return () => clearInterval(timer);
  }

  private async reconcileOnce(): Promise<void> {
    for (const projectRoot of this.controller.knownProjects()) {
      const listed = existsSync(projectRoot) ? await this.worktrees.list(projectRoot) : null;
      for (const entry of listed?.slice(1) ?? []) {
        if (!entry.bare && !this.controller.isManaged(entry.path)) await this.controller.discover(entry.path, projectRoot);
      }
      const gone = this.controller.list().filter((state) => (
        state.projectRoot === projectRoot && isGone(state.worktree, projectRoot, listed)
      ));
      for (const state of gone) await this.controller.forget(state.key);
    }
    await this.controller.sweepIdle();
  }
}
