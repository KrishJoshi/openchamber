import { z } from 'zod';

import { DATABASE_ISOLATIONS, DATABASE_KINDS } from './manifest-constants.ts';

export const SETUP_START_PATH = '/setup/start';
export const SETUP_STATUS_PATH = '/setup/status';
export const SETUP_CONTINUE_PATH = '/setup/continue';
export const SETUP_CONTINUE_REASONS = ['timeout', 'repairs'] as const;
export const SETUP_EVENT_TOPIC = 'setup';
export const SETUP_STATUSES = ['none', 'pending', 'ready', 'needs_attention'] as const;
export const SETUP_STEPS = ['draft', 'agent', 'manifest', 'bootstrap', 'checks', 'preview', 'commit'] as const;

export const setupStepResultSchema = z.object({
  step: z.string().min(1),
  passed: z.boolean(),
  summary: z.string(),
  skipped: z.boolean().optional(),
});

export const setupContinuationSchema = z.object({
  reason: z.enum(SETUP_CONTINUE_REASONS),
  failing: z.object({ step: z.string(), output: z.string(), preExisting: z.array(z.string()) }).nullable(),
  sandboxKey: z.string().nullable(),
});

export const setupRecordSchema = z.object({
  projectRoot: z.string(),
  status: z.enum(SETUP_STATUSES),
  phase: z.string().nullable(),
  sessionId: z.string().nullable(),
  branch: z.string().nullable(),
  worktree: z.string().nullable(),
  databaseIsolation: z.enum(DATABASE_ISOLATIONS).nullable(),
  databaseKind: z.enum(DATABASE_KINDS).nullable(),
  steps: z.array(setupStepResultSchema),
  previewUrl: z.string().nullable(),
  detail: z.string().nullable(),
  repairAttempts: z.number().int().nonnegative(),
  continuation: setupContinuationSchema.nullable().default(null),
  updatedAt: z.number(),
});

export const setupStartRequestSchema = z.object({
  projectRoot: z.string().trim().min(1),
  databaseIsolation: z.enum(DATABASE_ISOLATIONS).optional(),
});

export const setupContinueRequestSchema = z.object({ projectRoot: z.string().trim().min(1) });

export const setupStartResponseSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('needs_isolation'), databaseKind: z.enum(DATABASE_KINDS) }),
  z.object({ state: z.literal('started'), record: setupRecordSchema }),
  z.object({ state: z.literal('busy'), record: setupRecordSchema }),
  z.object({ state: z.literal('error'), error: z.string() }),
]);

export const setupStatusResponseSchema = z.object({ record: setupRecordSchema.nullable() });

export const setupEventSchema = z.object({ record: setupRecordSchema });

export type SetupStatus = (typeof SETUP_STATUSES)[number];
export type SetupStepResult = z.infer<typeof setupStepResultSchema>;
export type SetupRecord = z.infer<typeof setupRecordSchema>;
export type SetupStartRequest = z.infer<typeof setupStartRequestSchema>;
export type SetupContinueRequest = z.infer<typeof setupContinueRequestSchema>;
export type SetupContinuation = z.infer<typeof setupContinuationSchema>;
export type SetupStartResponse = z.infer<typeof setupStartResponseSchema>;
export type SetupStatusResponse = z.infer<typeof setupStatusResponseSchema>;
