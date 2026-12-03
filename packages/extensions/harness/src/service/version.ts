import { readFile } from 'node:fs/promises';

import { z } from 'zod';

const stampedManifestSchema = z.object({ version: z.string() });

export const readPackageVersion = async (): Promise<string> => {
  const raw = await readFile(new URL('../package.json', import.meta.url), 'utf8');
  return stampedManifestSchema.parse(JSON.parse(raw)).version;
};
