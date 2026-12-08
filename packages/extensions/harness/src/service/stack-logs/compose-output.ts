import { z } from 'zod';

import { parseLogMessage, structuredText } from '../../shared/log-parse.ts';
import type { ComposeService, LogLine } from '../../shared/logs-protocol.ts';
import {
  ANSI_ESCAPE,
  COMPOSE_PREFIX,
  CONTAINER_REPLICA_SUFFIX,
  DOCKER_TIMESTAMP,
  LOGS_LINE_MAX_CHARS,
} from './constants.ts';

export type ParsedLine = { line: LogLine; haystack: string };

const clampLine = (text: string): string => (text.length > LOGS_LINE_MAX_CHARS ? `${text.slice(0, LOGS_LINE_MAX_CHARS)}…` : text);

const splitPrefix = (text: string): { container: string; rest: string } => {
  const match = COMPOSE_PREFIX.exec(text);
  return match?.[1] && match[2] !== undefined ? { container: match[1].trim(), rest: match[2] } : { container: '', rest: text };
};

const splitTimestamp = (text: string): { ts: string; message: string } => {
  const match = DOCKER_TIMESTAMP.exec(text);
  return match?.[1] ? { ts: match[1], message: match[2] ?? '' } : { ts: '', message: text };
};

export const serviceOfContainer = (container: string, projectName: string): string => {
  const withoutProject = container.startsWith(`${projectName}-`) ? container.slice(projectName.length + 1) : container;
  return withoutProject.replace(CONTAINER_REPLICA_SUFFIX, '');
};

export const parseComposeLogLine = (rawLine: string, projectName: string): ParsedLine | null => {
  const clean = rawLine.replace(ANSI_ESCAPE, '').replace(/\r$/, '');
  if (!clean.trim()) return null;
  const { container, rest } = splitPrefix(clean);
  const { ts, message } = splitTimestamp(rest);
  const raw = clampLine(message);
  const structured = parseLogMessage(raw);
  const line: LogLine = {
    service: serviceOfContainer(container, projectName),
    container,
    ts,
    raw,
    level: structured.level,
    structured: structured.format === 'text' ? null : structured,
  };
  const haystack = structured.format === 'text' ? raw : `${raw}\n${structuredText(structured)}`;
  return { line, haystack: haystack.toLowerCase() };
};

export const parseComposeLogs = (stdout: string, projectName: string): ParsedLine[] => {
  const parsed: ParsedLine[] = [];
  for (const rawLine of stdout.split('\n')) {
    const entry = parseComposeLogLine(rawLine, projectName);
    if (entry) parsed.push(entry);
  }
  return parsed.map((entry, index) => ({ entry, index }))
    .sort((left, right) => (left.entry.line.ts === right.entry.line.ts ? left.index - right.index : left.entry.line.ts < right.entry.line.ts ? -1 : 1))
    .map(({ entry }) => entry);
};

export const boundLines = (lines: readonly LogLine[], maxLines: number, budgetBytes: number): { lines: LogLine[]; truncated: boolean } => {
  const kept: LogLine[] = [];
  let bytes = 0;
  for (let index = lines.length - 1; index >= 0 && kept.length < maxLines; index -= 1) {
    const line = lines[index];
    if (!line) continue;
    bytes += JSON.stringify(line).length;
    if (bytes > budgetBytes && kept.length > 0) break;
    kept.push(line);
  }
  kept.reverse();
  return { lines: kept, truncated: kept.length < lines.length };
};

const psEntrySchema = z.object({
  Service: z.string().catch(''),
  Name: z.string().catch(''),
  State: z.string().catch(''),
  Status: z.string().catch(''),
  Health: z.string().catch(''),
  ExitCode: z.number().nullable().catch(null),
}).passthrough();

const psEntries = (stdout: string): unknown[] => {
  const trimmed = stdout.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('[')) {
    const value: unknown = JSON.parse(trimmed);
    return Array.isArray(value) ? value : [];
  }
  return trimmed.split('\n').filter((line) => line.trim().startsWith('{')).map((line): unknown => JSON.parse(line));
};

export const parseComposePs = (stdout: string): ComposeService[] => psEntries(stdout)
  .map((entry) => psEntrySchema.safeParse(entry))
  .filter((result) => result.success)
  .map(({ data }) => ({
    service: data.Service,
    container: data.Name,
    state: data.State,
    status: data.Status,
    health: data.Health,
    exitCode: data.ExitCode,
  }))
  .sort((left, right) => left.service.localeCompare(right.service) || left.container.localeCompare(right.container));
