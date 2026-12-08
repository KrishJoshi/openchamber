import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { harnessManifestSchema, type HarnessManifest } from '../../shared/manifest.ts';
import { HARNESS_MANIFEST_RELPATH } from '../../shared/manifest-constants.ts';
import { HARNESS_DIR_RELPATH } from '../stored-setup/constants.ts';
import type { StoredSetup } from '../stored-setup/schema.ts';
import { SHARED_COMPOSE_RELPATH } from './constants.ts';

export type ManifestSource = 'worktree' | 'stored';

export type ResolvedManifest = {
  manifest: HarnessManifest;
  source: ManifestSource;
  filesRoot: string;
  mountHarnessDir: string | null;
};

export type ManifestRead = ResolvedManifest | { manifest: null; error: string | null };

export type ReadManifest = (worktree: string, projectRoot: string) => Promise<ManifestRead>;

export type StoredSetupReader = {
  read(projectRoot: string): Promise<StoredSetup | null>;
  filesRootOf(projectRoot: string): string;
};

const HARNESS_ONLY_FILES: readonly string[] = [HARNESS_MANIFEST_RELPATH, SHARED_COMPOSE_RELPATH];

const parseManifestText = (raw: string) => {
  try {
    return harnessManifestSchema.safeParse(JSON.parse(raw));
  } catch {
    return null;
  }
};

const readManifestIn = async (root: string): Promise<{ manifest: HarnessManifest } | { manifest: null; error: string | null }> => {
  const raw = await readFile(path.join(root, HARNESS_MANIFEST_RELPATH), 'utf8').catch(() => null);
  if (raw === null) return { manifest: null, error: null };
  const parsed = parseManifestText(raw);
  if (!parsed) return { manifest: null, error: `${HARNESS_MANIFEST_RELPATH} is not valid JSON` };
  return parsed.success
    ? { manifest: parsed.data }
    : { manifest: null, error: `${HARNESS_MANIFEST_RELPATH} is invalid: ${parsed.error.issues.map((issue) => issue.message).join('; ')}` };
};

const needsHarnessMount = (stored: StoredSetup, manifest: HarnessManifest): boolean => {
  const harnessOnly = new Set([manifest.preview?.compose, ...HARNESS_ONLY_FILES]);
  return stored.files.some((file) => !harnessOnly.has(file));
};

export const readWorktreeManifest: ReadManifest = async (worktree) => {
  const read = await readManifestIn(worktree);
  return read.manifest ? { manifest: read.manifest, source: 'worktree', filesRoot: worktree, mountHarnessDir: null } : read;
};

export const createManifestResolver = (stored: StoredSetupReader): ReadManifest => async (worktree, projectRoot) => {
  const own = await readWorktreeManifest(worktree, projectRoot);
  if (own.manifest) return own;
  const setup = await stored.read(projectRoot);
  if (!setup) return own;
  const filesRoot = stored.filesRootOf(projectRoot);
  const read = await readManifestIn(filesRoot);
  if (!read.manifest) return own.error ? own : read;
  const mountHarnessDir = needsHarnessMount(setup, read.manifest) ? path.join(filesRoot, HARNESS_DIR_RELPATH) : null;
  return { manifest: read.manifest, source: 'stored', filesRoot, mountHarnessDir };
};
