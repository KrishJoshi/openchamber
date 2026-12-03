import { z } from 'zod';

import {
  DATABASE_ISOLATIONS,
  DATABASE_KINDS,
  DEFAULT_PREVIEW_COMPOSE_RELPATH,
  DEFAULT_PREVIEW_HEALTH_PATH,
  DEFAULT_PREVIEW_READY_TIMEOUT_MS,
  DEFAULT_PREVIEW_SERVICE,
  HARNESS_MANIFEST_VERSION,
} from './manifest-constants.ts';

const nullableCommand = z.string().trim().min(1).nullable().default(null);

export const harnessManifestSchema = z.object({
  version: z.literal(HARNESS_MANIFEST_VERSION),
  preview: z
    .object({
      compose: z.string().trim().min(1).default(DEFAULT_PREVIEW_COMPOSE_RELPATH),
      service: z.string().trim().min(1).default(DEFAULT_PREVIEW_SERVICE),
      port: z.number().int().min(1).max(65_535),
      healthPath: z.string().startsWith('/').default(DEFAULT_PREVIEW_HEALTH_PATH),
      readyTimeoutMs: z.number().int().positive().default(DEFAULT_PREVIEW_READY_TIMEOUT_MS),
    })
    .nullable()
    .default(null),
  database: z
    .object({
      kind: z.enum(DATABASE_KINDS),
      isolation: z.enum(DATABASE_ISOLATIONS).default('task'),
      service: z.string().trim().min(1).nullable().default(null),
      dataPath: z.string().trim().min(1).nullable().default(null),
      migrate: nullableCommand,
    })
    .nullable()
    .default(null),
});

export type HarnessManifest = z.infer<typeof harnessManifestSchema>;
export type DatabaseIsolation = (typeof DATABASE_ISOLATIONS)[number];
export type DatabaseKind = (typeof DATABASE_KINDS)[number];
