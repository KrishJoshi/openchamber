import { z } from 'zod';

export const PREVIEW_STATUSES = ['none', 'starting', 'running', 'stopped', 'error'] as const;

export const PREVIEW_EVENT_TOPIC = 'preview';

export const PREVIEW_STARTING_POLL_MS = 3_000;

export const PREVIEW_PATHS = {
  list: '/previews',
  ensure: '/previews/ensure',
  stop: '/previews/stop',
  restart: '/previews/restart',
  logs: '/previews/logs',
} as const;

export const previewStateSchema = z.object({
  worktree: z.string(),
  projectRoot: z.string(),
  key: z.string(),
  status: z.enum(PREVIEW_STATUSES),
  url: z.string().nullable(),
  error: z.string().nullable(),
  updatedAt: z.number(),
});

export const previewListSchema = z.object({ previews: z.array(previewStateSchema) });

export const previewLogsSchema = z.object({ logs: z.string() });

export type PreviewStatus = (typeof PREVIEW_STATUSES)[number];
export type PreviewState = z.infer<typeof previewStateSchema>;
