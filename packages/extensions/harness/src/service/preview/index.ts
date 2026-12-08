import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import type { ServiceHost } from '@openchamber/sdk';

import { onSessionEvent } from '../events.ts';
import { SETUP_WORKTREES_DIR } from '../setup/constants.ts';
import { harnessDataDir, onSetupStored } from '../stored-setup/instance.ts';
import { StoredSetups } from '../stored-setup/store.ts';
import { PREVIEW_MAX_CONCURRENT_STARTS } from './constants.ts';
import { registerPreviewController, registerWorktreeResolver } from './contract.ts';
import { HarnessPreviewController } from './controller.ts';
import { describeError } from './errors.ts';
import { defaultExec, resolveKiriBin } from './exec.ts';
import { detectKiriDomain } from './kiri-compose.ts';
import { KiriStacks } from './kiri-stacks.ts';
import { createLimiter } from './limiter.ts';
import { createManifestResolver } from './manifest-reader.ts';
import { PreviewReconciler } from './reconciler.ts';
import { PreviewStore } from './store.ts';
import { PreviewSurfaces } from './surfaces.ts';
import { GitWorktrees, isWithin } from './worktrees.ts';

export const startPreviews = async (host: ServiceHost, env: NodeJS.ProcessEnv): Promise<() => void> => {
  const dataDir = harnessDataDir(env);
  const storedSetups = new StoredSetups(dataDir);
  const worktrees = new GitWorktrees(defaultExec);
  const setupWorktreesDir = path.join(dataDir, SETUP_WORKTREES_DIR);
  const controller = new HarnessPreviewController({
    stacks: new KiriStacks({
      dataDir,
      kiriBin: resolveKiriBin(),
      exec: defaultExec,
      fetchFn: fetch,
      sleep: (ms) => sleep(ms),
      resolveDomain: () => detectKiriDomain(),
    }),
    surfaces: new PreviewSurfaces(host),
    store: new PreviewStore(dataDir),
    readManifest: createManifestResolver(storedSetups),
    limiter: createLimiter(PREVIEW_MAX_CONCURRENT_STARTS),
    now: Date.now,
    isManaged: (worktree) => isWithin(worktree, setupWorktreesDir),
  });
  registerPreviewController(controller);
  registerWorktreeResolver(worktrees);
  const reconciler = new PreviewReconciler(controller, worktrees);
  const unsubscribe = onSessionEvent((request) => reconciler.handleSessionEvent(request));
  await controller.restore().catch((cause: unknown) => console.error(`[harness] preview restore failed: ${describeError(cause)}`));
  const addProject = (projectRoot: string): void => {
    void controller.addProject(projectRoot).catch((cause: unknown) => console.error(`[harness] tracking ${projectRoot} failed: ${describeError(cause)}`));
  };
  const stopStored = onSetupStored(addProject);
  for (const stored of await storedSetups.list()) addProject(stored.projectRoot);
  const stopLoop = reconciler.startLoop();
  return () => {
    stopLoop();
    unsubscribe();
    stopStored();
  };
};
