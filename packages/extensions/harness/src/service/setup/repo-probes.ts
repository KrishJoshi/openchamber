import path from 'node:path';

import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

import { FIREBASE_CONFIG_FILE } from './database-constants.ts';
import { EXISTING_COMPOSE_FILES } from './draft-constants.ts';
import { parseJsonSafe, readTextSafe } from './repo-scanner.ts';

const composeFileSchema = z.object({
  services: z.record(z.string(), z.object({ image: z.string().optional() }).nullable()).default({}),
});

const emulatorSchema = z.object({ host: z.string().optional(), port: z.number().int().optional() });

const firebaseConfigSchema = z.object({
  emulators: z.object({ firestore: emulatorSchema.optional(), pubsub: emulatorSchema.optional() }).optional(),
});

export type ExistingCompose = { file: string; services: Record<string, { image: string | null }> };
export type FirebaseConfig = z.infer<typeof firebaseConfigSchema>;

const parseComposeServices = (text: string): ExistingCompose['services'] => {
  let parsed: z.core.util.JSONType;
  try {
    parsed = z.json().parse(parseYaml(text));
  } catch {
    return {};
  }
  const result = composeFileSchema.safeParse(parsed);
  const services: ExistingCompose['services'] = {};
  for (const [name, service] of Object.entries(result.success ? result.data.services : {})) {
    services[name] = { image: service?.image ?? null };
  }
  return services;
};

export const readExistingCompose = (repoPath: string): ExistingCompose | null => {
  for (const file of EXISTING_COMPOSE_FILES) {
    const text = readTextSafe(path.join(repoPath, file));
    if (text !== null) return { file, services: parseComposeServices(text) };
  }
  return null;
};

export const readFirebaseConfig = (repoPath: string): FirebaseConfig | null => {
  const text = readTextSafe(path.join(repoPath, FIREBASE_CONFIG_FILE));
  if (text === null) return null;
  const result = firebaseConfigSchema.safeParse(parseJsonSafe(text));
  return result.success ? result.data : null;
};
