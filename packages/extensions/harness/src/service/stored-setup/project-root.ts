import { defaultExec } from '../preview/exec.ts';
import { canonicalPath, GitWorktrees } from '../preview/worktrees.ts';

const worktrees = new GitWorktrees(defaultExec);

export const resolveProjectRoot = async (directory: string): Promise<string> => {
  const canonical = canonicalPath(directory);
  const resolved = await worktrees.resolve(canonical).catch(() => null);
  return canonicalPath(resolved?.projectRoot ?? canonical);
};
