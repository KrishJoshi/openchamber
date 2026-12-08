import type { ServiceHost } from '@openchamber/sdk';

import {
  SETUP_FORGET_PATH,
  SETUP_IMPORT_PATH,
  SETUP_SAVE_TO_REPO_PATH,
  type SetupActionResponse,
  setupProjectRequestSchema,
} from '../../shared/setup-protocol.ts';
import type { Route, RouteResult } from '../router.ts';
import { parseJsonSafe } from '../setup/repo-scanner.ts';
import { runCommand } from '../setup/shell.ts';
import { harnessDataDir, storedSetupService } from './instance.ts';
import { resolveProjectRoot } from './project-root.ts';
import { saveStoredSetupToRepo } from './save-to-repo.ts';
import { summarizeStoredSetup } from './summary.ts';

const respond = (body: SetupActionResponse): RouteResult => ({ status: body.state === 'error' ? 400 : 200, body });

const projectRootOf = async (body: string): Promise<string | null> => {
  const parsed = setupProjectRequestSchema.safeParse(parseJsonSafe(body));
  if (!parsed.success) return null;
  return resolveProjectRoot(parsed.data.projectRoot);
};

type Action = (host: ServiceHost, projectRoot: string) => Promise<SetupActionResponse>;

const action = (path: string, run: Action): Route => ({
  method: 'POST',
  path,
  handle: async ({ host, body }) => {
    const projectRoot = await projectRootOf(body);
    if (!projectRoot) return respond({ state: 'error', error: 'projectRoot is required' });
    try {
      return respond(await run(host, projectRoot));
    } catch (error) {
      return respond({ state: 'error', error: error instanceof Error ? error.message : String(error) });
    }
  },
});

export const storedSetupRoutes: readonly Route[] = [
  action(SETUP_SAVE_TO_REPO_PATH, async (host, projectRoot) => {
    const service = storedSetupService(host);
    const result = await saveStoredSetupToRepo({ stored: service, run: runCommand, dataDir: harnessDataDir(), now: Date.now }, projectRoot);
    if (result.state === 'error') return result;
    return { state: 'done', stored: summarizeStoredSetup(await service.read(projectRoot)) };
  }),
  action(SETUP_FORGET_PATH, async (host, projectRoot) => {
    await storedSetupService(host).forget(projectRoot);
    return { state: 'done', stored: null };
  }),
  action(SETUP_IMPORT_PATH, async (host, projectRoot) => {
    const result = await storedSetupService(host).importFromBranch(projectRoot, null);
    if (result.state === 'error') return result;
    if (result.state === 'none') return { state: 'error', error: 'No committed harness/setup branch to import.' };
    return { state: 'done', stored: summarizeStoredSetup(await storedSetupService(host).read(projectRoot)) };
  }),
];
