import path from 'node:path';

import { captureWorktreeFiles } from '../stored-setup/capture.ts';
import type { StoredSetupSource } from '../stored-setup/schema.ts';
import { PROJECT_CONFIG_RELPATH, PROJECT_CONFIG_VERSION } from './constants.ts';
import { parseProjectConfig, type ProjectConfig } from './project-config.ts';
import { readTextSafe } from './repo-scanner.ts';
import { type CommandRunner, gitRunner } from './shell.ts';

export type SetupOutput = { files: Record<string, string>; config: ProjectConfig; source: StoredSetupSource };

export const readSetupOutput = async (run: CommandRunner, projectRoot: string, worktree: string): Promise<SetupOutput> => {
  const git = gitRunner(run);
  const files = await captureWorktreeFiles(worktree);
  const configText = readTextSafe(path.join(worktree, PROJECT_CONFIG_RELPATH));
  const config = (configText === null ? null : parseProjectConfig(configText).config) ?? { version: PROJECT_CONFIG_VERSION };
  const branch = await git(['rev-parse', '--abbrev-ref', 'HEAD'], projectRoot).catch(() => null);
  const commit = await git(['rev-parse', 'HEAD'], worktree).catch(() => null);
  return { files, config, source: { kind: 'setup', branch, commit } };
};
