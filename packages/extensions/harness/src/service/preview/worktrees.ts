import { realpathSync } from 'node:fs';
import path from 'node:path';

import { GIT_BIN } from './constants.ts';
import type { ExecFn } from './exec.ts';

export type WorktreeEntry = { path: string; branch: string | null; bare: boolean };

export type ResolvedWorktree = { worktree: string; projectRoot: string; branch: string | null; linked: boolean };

const BRANCH_REF_PREFIX = 'refs/heads/';

export const canonicalPath = (target: string): string => {
  const absolute = path.resolve(target);
  const missing: string[] = [];
  for (let current = absolute; ; current = path.dirname(current)) {
    try {
      return path.join(realpathSync.native(current), ...missing.reverse());
    } catch {
      if (current === path.dirname(current)) return absolute;
      missing.push(path.basename(current));
    }
  }
};

export const isWithin = (target: string, directory: string): boolean => {
  const relative = path.relative(canonicalPath(directory), canonicalPath(target));
  return relative.length > 0 && !relative.startsWith('..') && !path.isAbsolute(relative);
};

export const samePath = (left: string, right: string): boolean => canonicalPath(left) === canonicalPath(right);

export const parseWorktreeList = (porcelain: string): WorktreeEntry[] => {
  const entries: WorktreeEntry[] = [];
  let current: WorktreeEntry | null = null;
  for (const line of porcelain.split('\n')) {
    if (line.startsWith('worktree ')) {
      current = { path: line.slice('worktree '.length), branch: null, bare: false };
      entries.push(current);
    } else if (current && line.startsWith('branch ')) {
      const ref = line.slice('branch '.length);
      current.branch = ref.startsWith(BRANCH_REF_PREFIX) ? ref.slice(BRANCH_REF_PREFIX.length) : ref;
    } else if (current && line === 'bare') {
      current.bare = true;
    }
  }
  return entries;
};

export class GitWorktrees {
  constructor(private readonly exec: ExecFn) {}

  async list(projectRoot: string): Promise<WorktreeEntry[] | null> {
    const result = await this.exec(GIT_BIN, ['-C', projectRoot, 'worktree', 'list', '--porcelain']);
    return result.exitCode === 0 ? parseWorktreeList(result.stdout) : null;
  }

  async resolve(directory: string): Promise<ResolvedWorktree | null> {
    const toplevel = await this.exec(GIT_BIN, ['-C', directory, 'rev-parse', '--show-toplevel']);
    if (toplevel.exitCode !== 0) return null;
    const root = toplevel.stdout.trim();
    const entries = await this.list(root);
    const main = entries?.[0];
    const entry = entries?.find((candidate) => samePath(candidate.path, root));
    if (!main || !entry) return null;
    return { worktree: entry.path, projectRoot: main.path, branch: entry.branch, linked: entry !== main };
  }
}
