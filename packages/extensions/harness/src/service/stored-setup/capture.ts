import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import type { Git } from '../setup/shell.ts';
import { HARNESS_DIR_RELPATH, STORED_SETUP_MAX_FILE_BYTES, STORED_SETUP_MAX_FILES } from './constants.ts';

const tooMany = (): Error => new Error(`${HARNESS_DIR_RELPATH} holds more than ${STORED_SETUP_MAX_FILES} files; Harness stores at most that many.`);

const walk = async (root: string, relDir: string, files: Record<string, string>): Promise<void> => {
  const entries = await readdir(path.join(root, relDir), { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const relPath = path.posix.join(relDir, entry.name);
    if (entry.isDirectory()) {
      await walk(root, relPath, files);
      continue;
    }
    if (!entry.isFile()) continue;
    const absolute = path.join(root, relPath);
    if ((await lstat(absolute)).size > STORED_SETUP_MAX_FILE_BYTES) continue;
    if (Object.keys(files).length >= STORED_SETUP_MAX_FILES) throw tooMany();
    files[relPath] = await readFile(absolute, 'utf8');
  }
};

export const captureWorktreeFiles = async (worktree: string): Promise<Record<string, string>> => {
  const files: Record<string, string> = {};
  await walk(worktree, HARNESS_DIR_RELPATH, files);
  return files;
};

export const captureRefFiles = async (git: Git, projectRoot: string, ref: string): Promise<Record<string, string>> => {
  const listed = await git(['ls-tree', '-r', '--name-only', ref, '--', HARNESS_DIR_RELPATH], projectRoot);
  const paths = listed.split('\n').map((line) => line.trim()).filter(Boolean);
  if (paths.length > STORED_SETUP_MAX_FILES) throw tooMany();
  const files: Record<string, string> = {};
  for (const relPath of paths) files[relPath] = await git(['show', `${ref}:${relPath}`], projectRoot);
  return files;
};

export const readRefText = async (git: Git, projectRoot: string, ref: string, relPath: string): Promise<string | null> => (
  git(['show', `${ref}:${relPath}`], projectRoot).catch(() => null)
);
