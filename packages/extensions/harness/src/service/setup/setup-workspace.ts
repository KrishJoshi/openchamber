import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  SETUP_BRANCH_BASE,
  SETUP_BRANCH_MAX_SUFFIX,
  SETUP_COMMIT_MESSAGE,
  SETUP_GIT_AUTHOR_ENV,
  SETUP_GIT_TIMEOUT_MS,
  SETUP_MULTI_SERVICE_THRESHOLD,
  SETUP_MULTI_SERVICE_TIMEOUT_MS,
  SETUP_TOTAL_TIMEOUT_MS,
  SETUP_WORKTREES_DIR,
} from './constants.ts';
import { projectKeyOf } from './project-config.ts';
import { composeServiceCount } from './repo-probes.ts';
import { type CommandRunner, gitRunner } from './shell.ts';

export type SetupWorktree = { branch: string; worktree: string };

const branchExists = async (run: CommandRunner, projectRoot: string, branch: string): Promise<boolean> => {
  const result = await run({ command: 'git', args: ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], cwd: projectRoot, timeoutMs: SETUP_GIT_TIMEOUT_MS });
  return result.exitCode === 0;
};

const worktreeDirFor = (dataDir: string, projectRoot: string, branch: string): string => {
  const hash = createHash('sha256').update(projectRoot).digest('hex').slice(0, 8);
  return path.join(dataDir, SETUP_WORKTREES_DIR, `${projectKeyOf(projectRoot)}-${hash}`, branch.replace(/[^A-Za-z0-9._-]+/g, '-'));
};

export const resolveRepoRoot = async (run: CommandRunner, directory: string): Promise<string> => (
  gitRunner(run)(['rev-parse', '--show-toplevel'], directory)
);

export const createSetupWorktree = async (run: CommandRunner, projectRoot: string, dataDir: string): Promise<SetupWorktree> => {
  for (let index = 1; index <= SETUP_BRANCH_MAX_SUFFIX; index += 1) {
    const branch = index === 1 ? SETUP_BRANCH_BASE : `${SETUP_BRANCH_BASE}-${index}`;
    const worktree = worktreeDirFor(dataDir, projectRoot, branch);
    if (existsSync(worktree) || await branchExists(run, projectRoot, branch)) continue;
    await mkdir(path.dirname(worktree), { recursive: true });
    await gitRunner(run)(['worktree', 'add', '-b', branch, worktree, 'HEAD'], projectRoot);
    return { branch, worktree };
  }
  throw new Error(`No free ${SETUP_BRANCH_BASE} branch name in ${projectRoot}`);
};

export const insideRoot = (root: string, relPath: string): string => {
  const absolute = path.resolve(root, relPath);
  const relative = path.relative(root, absolute);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error(`Refusing to write outside the worktree: ${relPath}`);
  return absolute;
};

export const writeDraftFiles = async (root: string, files: Record<string, string>): Promise<string[]> => {
  for (const [relPath, content] of Object.entries(files)) {
    const absolute = insideRoot(root, relPath);
    await mkdir(path.dirname(absolute), { recursive: true });
    await writeFile(absolute, content, 'utf8');
  }
  return Object.keys(files);
};

const hasIdentity = async (run: CommandRunner, worktree: string): Promise<boolean> => {
  const result = await run({ command: 'git', args: ['config', 'user.email'], cwd: worktree, timeoutMs: SETUP_GIT_TIMEOUT_MS });
  return result.exitCode === 0 && result.output.trim().length > 0;
};

export const commitSetup = async (run: CommandRunner, worktree: string): Promise<boolean> => {
  const git = gitRunner(run);
  await git(['add', '-A'], worktree);
  if ((await git(['status', '--porcelain'], worktree)).length === 0) return false;
  const env = await hasIdentity(run, worktree) ? undefined : {
    ...SETUP_GIT_AUTHOR_ENV,
    GIT_COMMITTER_NAME: SETUP_GIT_AUTHOR_ENV.GIT_AUTHOR_NAME,
    GIT_COMMITTER_EMAIL: SETUP_GIT_AUTHOR_ENV.GIT_AUTHOR_EMAIL,
  };
  await git(['commit', '--no-verify', '-m', SETUP_COMMIT_MESSAGE], worktree, env);
  return true;
};

export const removeSetupWorktree = async (run: CommandRunner, projectRoot: string, worktree: string, branch: string | null): Promise<void> => {
  const git = gitRunner(run);
  if (existsSync(worktree)) await git(['worktree', 'remove', '--force', worktree], projectRoot);
  await git(['worktree', 'prune'], projectRoot);
  if (branch && await branchExists(run, projectRoot, branch)) await git(['branch', '-D', branch], projectRoot);
};

export const setupWallTimeMs = (worktree: string): number => (
  composeServiceCount(worktree) > SETUP_MULTI_SERVICE_THRESHOLD ? SETUP_MULTI_SERVICE_TIMEOUT_MS : SETUP_TOTAL_TIMEOUT_MS
);
