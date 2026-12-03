import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { harnessManifestSchema, type HarnessManifest } from '../../shared/manifest.ts';
import { HARNESS_MANIFEST_RELPATH } from '../../shared/manifest-constants.ts';

export type ManifestRead = { manifest: HarnessManifest } | { manifest: null; error: string | null };

export type ReadManifest = (worktree: string) => Promise<ManifestRead>;

const parseManifestText = (raw: string) => {
  try {
    return harnessManifestSchema.safeParse(JSON.parse(raw));
  } catch {
    return null;
  }
};

export const readWorktreeManifest: ReadManifest = async (worktree) => {
  const raw = await readFile(path.join(worktree, HARNESS_MANIFEST_RELPATH), 'utf8').catch(() => null);
  if (raw === null) return { manifest: null, error: null };
  const parsed = parseManifestText(raw);
  if (!parsed) return { manifest: null, error: `${HARNESS_MANIFEST_RELPATH} is not valid JSON` };
  return parsed.success
    ? { manifest: parsed.data }
    : { manifest: null, error: `${HARNESS_MANIFEST_RELPATH} is invalid: ${parsed.error.issues.map((issue) => issue.message).join('; ')}` };
};
