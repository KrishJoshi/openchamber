import type { HostClient } from '@openchamber/sdk';

import { PREVIEW_PATHS, previewListSchema, previewLogsSchema, type PreviewState } from './preview-protocol.ts';

const ensureOk = (status: number, body: string): string => {
  if (status >= 200 && status < 300) return body;
  throw new Error(`HTTP ${status}: ${body.slice(0, 200)}`);
};

const isInside = (directory: string, worktree: string): boolean => (
  directory === worktree || directory.startsWith(`${worktree}/`)
);

export const listPreviews = async (host: HostClient): Promise<PreviewState[]> => {
  const answer = await host.serviceRequest({ method: 'GET', path: PREVIEW_PATHS.list });
  return previewListSchema.parse(JSON.parse(ensureOk(answer.status, answer.body))).previews;
};

export const findPreviewFor = (previews: readonly PreviewState[], directory: string): PreviewState | null => {
  const matches = previews.filter((preview) => isInside(directory, preview.worktree));
  return matches.sort((left, right) => right.worktree.length - left.worktree.length)[0] ?? null;
};

export const fetchPreviewLogs = async (host: HostClient, worktree: string, tail: number): Promise<string> => {
  const answer = await host.serviceRequest({ method: 'GET', path: PREVIEW_PATHS.logs, query: { worktree, tail: String(tail) } });
  return previewLogsSchema.parse(JSON.parse(ensureOk(answer.status, answer.body))).logs;
};

export const postPreviewAction = async (
  host: HostClient,
  action: 'ensure' | 'stop' | 'restart',
  worktree: string,
): Promise<void> => {
  const answer = await host.serviceRequest({ method: 'POST', path: PREVIEW_PATHS[action], body: JSON.stringify({ worktree }) });
  ensureOk(answer.status, answer.body);
};
