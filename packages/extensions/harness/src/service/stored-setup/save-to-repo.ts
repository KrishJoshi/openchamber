import path from 'node:path';

import { PROJECT_CONFIG_RELPATH, SETUP_JSON_INDENT } from '../setup/constants.ts';
import { mergeProjectConfig, parseProjectConfig } from '../setup/project-config.ts';
import { readTextSafe } from '../setup/repo-scanner.ts';
import { commitSetup, createSetupWorktree, removeSetupWorktree, writeDraftFiles } from '../setup/setup-workspace.ts';
import { type CommandRunner, gitRunner } from '../setup/shell.ts';
import { captureWorktreeFiles } from './capture.ts';
import { NO_STORED_SETUP_MESSAGE, NOTHING_TO_SAVE_MESSAGE } from './constants.ts';
import type { SavedToRepo } from './schema.ts';
import type { StoredSetupService } from './stored-setup-service.ts';

export type SaveToRepoDeps = {
  stored: Pick<StoredSetupService, 'read' | 'filesRootOf' | 'markSavedToRepo'>;
  run: CommandRunner;
  dataDir: string;
  now: () => number;
};

export type SaveToRepoResult = { state: 'saved'; savedToRepo: SavedToRepo } | { state: 'error'; error: string };

export const saveStoredSetupToRepo = async (deps: SaveToRepoDeps, projectRoot: string): Promise<SaveToRepoResult> => {
  const stored = await deps.stored.read(projectRoot);
  if (!stored) return { state: 'error', error: NO_STORED_SETUP_MESSAGE };
  const files = await captureWorktreeFiles(deps.stored.filesRootOf(stored.projectRoot));
  const { branch, worktree } = await createSetupWorktree(deps.run, stored.projectRoot, deps.dataDir);
  try {
    const existingText = readTextSafe(path.join(worktree, PROJECT_CONFIG_RELPATH));
    const existing = existingText === null ? null : parseProjectConfig(existingText).config;
    const config = mergeProjectConfig(stored.config, existing);
    await writeDraftFiles(worktree, { ...files, [PROJECT_CONFIG_RELPATH]: `${JSON.stringify(config, null, SETUP_JSON_INDENT)}\n` });
    if (!(await commitSetup(deps.run, worktree))) {
      await removeSetupWorktree(deps.run, stored.projectRoot, worktree, branch);
      return { state: 'error', error: NOTHING_TO_SAVE_MESSAGE };
    }
    const commit = await gitRunner(deps.run)(['rev-parse', 'HEAD'], worktree);
    const savedToRepo: SavedToRepo = { branch, commit, at: deps.now() };
    await deps.stored.markSavedToRepo(stored.projectRoot, savedToRepo);
    await removeSetupWorktree(deps.run, stored.projectRoot, worktree, null);
    return { state: 'saved', savedToRepo };
  } catch (error) {
    await removeSetupWorktree(deps.run, stored.projectRoot, worktree, branch).catch(() => undefined);
    return { state: 'error', error: `Saving the setup to the repository failed: ${error instanceof Error ? error.message : String(error)}` };
  }
};
