import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { z } from 'zod';

import { LOGS_DEFAULT_TAIL, LOGS_MAX_LINES, LOGS_PATHS, type LogLine } from '../../shared/logs-protocol.ts';
import type { Route, RouteResult } from '../router.ts';
import { getPreviewController, type PreviewStackTarget } from '../preview/contract.ts';
import { describeError } from '../preview/errors.ts';
import { defaultExec, type ExecFn } from '../preview/exec.ts';
import { canonicalPath } from '../preview/worktrees.ts';
import { readBranch, readComposeLogs, readComposeServices } from './compose-logs.ts';
import { boundLines } from './compose-output.ts';
import {
  LOGS_EXEC_TIMEOUT_MS,
  LOGS_EXPORT_DIR_NAME,
  LOGS_EXPORT_FILE_PREFIX,
  LOGS_EXPORT_MAX_LINES,
  LOGS_EXPORT_TIMEOUT_MS,
  LOGS_RESPONSE_BUDGET_BYTES,
  LOGS_SEARCH_MAX_CHARS,
  LOGS_SEARCH_SCAN_LINES,
  SAFE_FILE_CHARS,
  SERVICE_NAME_PATTERN,
  SINCE_PATTERN,
} from './constants.ts';

export type LogsDeps = {
  resolve: (worktree: string) => Promise<PreviewStackTarget | null>;
  exec: ExecFn;
  exportDir: () => string;
  writeExport: (filePath: string, content: string) => Promise<void>;
  now: () => Date;
};

const baseQuery = z.object({ worktree: z.string().trim().min(1) });
const linesQuery = baseQuery.extend({
  service: z.string().trim().regex(SERVICE_NAME_PATTERN, 'service is not a compose service name').optional(),
  since: z.string().trim().regex(SINCE_PATTERN, 'since must be an RFC 3339 timestamp or a duration').optional(),
  tail: z.coerce.number().int().positive().optional(),
  search: z.string().max(LOGS_SEARCH_MAX_CHARS).optional(),
});

const badRequest = (issues: z.ZodError): RouteResult => ({ status: 400, body: { error: issues.issues.map((issue) => issue.message).join('; ') } });
const notTracked = (worktree: string): RouteResult => ({ status: 404, body: { error: `No preview is tracked for ${worktree}` } });

const targetOf = (worktree: string): string => (worktree.startsWith('/') ? canonicalPath(worktree) : worktree);
const isTimestamp = (since: string | undefined): since is string => Boolean(since && since.includes('T'));

const lastTimestamp = (lines: readonly LogLine[]): string | null => {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const ts = lines[index]?.ts;
    if (ts) return ts;
  }
  return null;
};

const collectLines = async (deps: LogsDeps, stack: PreviewStackTarget, query: z.infer<typeof linesQuery>, maxLines: number, timeoutMs: number) => {
  const needle = query.search?.trim().toLowerCase() ?? '';
  const tail = Math.min(query.tail ?? LOGS_DEFAULT_TAIL, maxLines);
  const parsed = await readComposeLogs(deps.exec, stack, {
    service: query.service,
    since: query.since,
    tail: needle ? Math.max(tail, LOGS_SEARCH_SCAN_LINES) : tail,
    timeoutMs,
  });
  const matching = needle ? parsed.filter((entry) => entry.haystack.includes(needle)) : parsed;
  const sinceTs = isTimestamp(query.since) ? query.since : null;
  return { lines: matching.map((entry) => entry.line).filter((line) => !sinceTs || !line.ts || line.ts >= sinceTs), tail, scanned: parsed.length };
};

export const createLogsRoutes = (deps: LogsDeps): readonly Route[] => [
  {
    method: 'GET',
    path: LOGS_PATHS.services,
    handle: async ({ query }): Promise<RouteResult> => {
      const parsed = baseQuery.safeParse(Object.fromEntries(query));
      if (!parsed.success) return badRequest(parsed.error);
      try {
        const stack = await deps.resolve(targetOf(parsed.data.worktree));
        if (!stack) return notTracked(parsed.data.worktree);
        const [{ services, error }, branch] = await Promise.all([readComposeServices(deps.exec, stack), readBranch(deps.exec, stack.state.worktree)]);
        return { status: 200, body: { preview: stack.state, branch, services, error } };
      } catch (cause) {
        return { status: 500, body: { error: describeError(cause) } };
      }
    },
  },
  {
    method: 'GET',
    path: LOGS_PATHS.lines,
    handle: async ({ query }): Promise<RouteResult> => {
      const parsed = linesQuery.safeParse(Object.fromEntries(query));
      if (!parsed.success) return badRequest(parsed.error);
      try {
        const stack = await deps.resolve(targetOf(parsed.data.worktree));
        if (!stack) return notTracked(parsed.data.worktree);
        const collected = await collectLines(deps, stack, parsed.data, LOGS_MAX_LINES, LOGS_EXEC_TIMEOUT_MS);
        const bounded = boundLines(collected.lines, collected.tail, LOGS_RESPONSE_BUDGET_BYTES);
        const cursor = lastTimestamp(bounded.lines) ?? parsed.data.since ?? null;
        return { status: 200, body: { lines: bounded.lines, cursor, truncated: bounded.truncated, scanned: collected.scanned } };
      } catch (cause) {
        return { status: 502, body: { error: describeError(cause) } };
      }
    },
  },
  {
    method: 'POST',
    path: LOGS_PATHS.export,
    handle: async ({ body }): Promise<RouteResult> => {
      let json: unknown;
      try {
        json = JSON.parse(body || '{}');
      } catch {
        return { status: 400, body: { error: 'body is not JSON' } };
      }
      const parsed = linesQuery.omit({ since: true, tail: true }).safeParse(json);
      if (!parsed.success) return badRequest(parsed.error);
      try {
        const stack = await deps.resolve(targetOf(parsed.data.worktree));
        if (!stack) return notTracked(parsed.data.worktree);
        const collected = await collectLines(deps, stack, { ...parsed.data, tail: LOGS_EXPORT_MAX_LINES }, LOGS_EXPORT_MAX_LINES, LOGS_EXPORT_TIMEOUT_MS);
        const stamp = deps.now().toISOString().replace(/[:.]/g, '-');
        const name = [LOGS_EXPORT_FILE_PREFIX, stack.projectName, parsed.data.service ?? 'all', stamp].join('-').replace(SAFE_FILE_CHARS, '_');
        const filePath = path.join(deps.exportDir(), `${name}.log`);
        const text = collected.lines.map((line) => [line.ts, line.container, line.raw].filter(Boolean).join(' ')).join('\n');
        await deps.writeExport(filePath, `${text}\n`);
        return { status: 200, body: { path: filePath, lines: collected.lines.length } };
      } catch (cause) {
        return { status: 502, body: { error: describeError(cause) } };
      }
    },
  },
];

export const logsRoutes = createLogsRoutes({
  resolve: (worktree) => getPreviewController().stackTarget(worktree),
  exec: defaultExec,
  exportDir: () => path.join(os.homedir(), LOGS_EXPORT_DIR_NAME),
  writeExport: async (filePath, content) => {
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, content, 'utf8');
  },
  now: () => new Date(),
});
