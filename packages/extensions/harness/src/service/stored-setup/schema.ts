import { z } from 'zod';

import { DATABASE_ISOLATIONS } from '../../shared/manifest-constants.ts';
import { savedToRepoSchema, STORED_SETUP_SOURCE_KINDS } from '../../shared/setup-protocol.ts';
import { projectConfigSchema } from '../setup/project-config.ts';
import { STORED_SETUP_VERSION } from './constants.ts';

export const storedSetupSchema = z.object({
  version: z.literal(STORED_SETUP_VERSION),
  projectRoot: z.string().min(1),
  savedAt: z.number(),
  source: z.object({
    kind: z.enum(STORED_SETUP_SOURCE_KINDS),
    branch: z.string().nullable(),
    commit: z.string().nullable(),
  }),
  files: z.array(z.string().min(1)),
  databaseIsolation: z.enum(DATABASE_ISOLATIONS).nullable(),
  config: projectConfigSchema,
  personal: z.object({ commands: z.array(z.string()), actionIds: z.array(z.string()) }),
  savedToRepo: savedToRepoSchema.nullable().default(null),
});

export type StoredSetup = z.infer<typeof storedSetupSchema>;
export type StoredSetupSource = StoredSetup['source'];
export type SavedToRepo = z.infer<typeof savedToRepoSchema>;
