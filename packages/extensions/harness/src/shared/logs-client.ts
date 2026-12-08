import type { HostClient } from '@openchamber/sdk';

import {
  LOGS_PATHS,
  logExportResponseSchema,
  logLinesResponseSchema,
  logServicesResponseSchema,
  type LogExportResponse,
  type LogLinesQuery,
  type LogLinesResponse,
  type LogServicesResponse,
} from './logs-protocol.ts';

const bodyOf = (status: number, body: string): unknown => {
  if (status >= 200 && status < 300) return JSON.parse(body);
  let message = body.slice(0, 300);
  try {
    const parsed: unknown = JSON.parse(body);
    if (typeof parsed === 'object' && parsed !== null && 'error' in parsed && typeof parsed.error === 'string') message = parsed.error;
  } catch {
    message = body.slice(0, 300);
  }
  throw new Error(`HTTP ${status}: ${message}`);
};

export const fetchLogServices = async (host: HostClient, worktree: string): Promise<LogServicesResponse> => {
  const answer = await host.serviceRequest({ method: 'GET', path: LOGS_PATHS.services, query: { worktree } });
  return logServicesResponseSchema.parse(bodyOf(answer.status, answer.body));
};

export const fetchLogLines = async (host: HostClient, query: LogLinesQuery): Promise<LogLinesResponse> => {
  const params: Record<string, string> = { worktree: query.worktree };
  if (query.service) params.service = query.service;
  if (query.since) params.since = query.since;
  if (query.tail) params.tail = String(query.tail);
  if (query.search) params.search = query.search;
  const answer = await host.serviceRequest({ method: 'GET', path: LOGS_PATHS.lines, query: params });
  return logLinesResponseSchema.parse(bodyOf(answer.status, answer.body));
};

export const exportLogs = async (host: HostClient, query: Pick<LogLinesQuery, 'worktree' | 'service' | 'search'>): Promise<LogExportResponse> => {
  const answer = await host.serviceRequest({ method: 'POST', path: LOGS_PATHS.export, body: JSON.stringify(query) });
  return logExportResponseSchema.parse(bodyOf(answer.status, answer.body));
};
