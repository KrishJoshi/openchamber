import { z } from 'zod';

import { LOG_FORMATS, LOG_LEVELS } from './log-parse-constants.ts';
import { previewStateSchema } from './preview-protocol.ts';

export const LOGS_PATHS = {
  services: '/logs/services',
  lines: '/logs/lines',
  export: '/logs/export',
} as const;

export const LOGS_DEFAULT_TAIL = 500;
export const LOGS_MAX_LINES = 2_000;

const scalarSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

export const structuredLogSchema = z.object({
  ts: z.string().nullable(),
  level: z.enum(LOG_LEVELS).nullable(),
  message: z.string(),
  traceId: z.string().nullable(),
  spanId: z.string().nullable(),
  attrs: z.record(z.string(), scalarSchema),
  resource: z.record(z.string(), scalarSchema),
  format: z.enum(LOG_FORMATS),
});

export const logLineSchema = z.object({
  service: z.string(),
  container: z.string(),
  ts: z.string(),
  raw: z.string(),
  level: z.enum(LOG_LEVELS).nullable(),
  structured: structuredLogSchema.nullable(),
});

export const logLinesResponseSchema = z.object({
  lines: z.array(logLineSchema),
  cursor: z.string().nullable(),
  truncated: z.boolean(),
  scanned: z.number(),
});

export const composeServiceSchema = z.object({
  service: z.string(),
  container: z.string(),
  state: z.string(),
  status: z.string(),
  health: z.string(),
  exitCode: z.number().nullable(),
});

export const logServicesResponseSchema = z.object({
  preview: previewStateSchema,
  branch: z.string().nullable(),
  services: z.array(composeServiceSchema),
  error: z.string().nullable(),
});

export const logExportResponseSchema = z.object({ path: z.string(), lines: z.number() });

export type LogLine = z.infer<typeof logLineSchema>;
export type LogLinesResponse = z.infer<typeof logLinesResponseSchema>;
export type ComposeService = z.infer<typeof composeServiceSchema>;
export type LogServicesResponse = z.infer<typeof logServicesResponseSchema>;
export type LogExportResponse = z.infer<typeof logExportResponseSchema>;

export type LogLinesQuery = {
  worktree: string;
  service?: string;
  since?: string;
  tail?: number;
  search?: string;
};
