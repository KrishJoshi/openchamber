import { z } from 'zod';

import { PREVIEW_PATHS } from '../../shared/preview-protocol.ts';
import type { Route, RouteResult } from '../router.ts';
import { getPreviewController, getWorktreeResolver } from './contract.ts';
import { describeError } from './errors.ts';

const absolutePath = z.string().trim().min(1).refine((value) => value.startsWith('/'), 'must be an absolute path');

const ensureBodySchema = z.object({ worktree: absolutePath, projectRoot: absolutePath.optional(), key: z.string().trim().min(1).optional() });
const targetBodySchema = z.object({ worktree: z.string().trim().min(1) });
const logsQuerySchema = z.object({ worktree: z.string().trim().min(1), tail: z.coerce.number().int().positive().optional() });

const parseJsonBody = (body: string) => {
  try {
    return { ok: true as const, value: JSON.parse(body || '{}') };
  } catch {
    return { ok: false as const };
  }
};

const badRequest = (error: string): RouteResult => ({ status: 400, body: { error } });

const readBody = <T>(schema: z.ZodType<T>, body: string): { data: T } | { failure: RouteResult } => {
  const json = parseJsonBody(body);
  if (!json.ok) return { failure: badRequest('body is not JSON') };
  const parsed = schema.safeParse(json.value);
  return parsed.success ? { data: parsed.data } : { failure: badRequest(parsed.error.issues.map((issue) => issue.message).join('; ')) };
};

const failed = (cause: unknown): RouteResult => ({ status: 500, body: { error: describeError(cause) } });

export const previewRoutes: readonly Route[] = [
  {
    method: 'GET',
    path: PREVIEW_PATHS.list,
    handle: () => ({ status: 200, body: { previews: getPreviewController().list() } }),
  },
  {
    method: 'POST',
    path: PREVIEW_PATHS.ensure,
    handle: async ({ body }) => {
      const input = readBody(ensureBodySchema, body);
      if ('failure' in input) return input.failure;
      const { worktree, key } = input.data;
      const resolved = input.data.projectRoot ? null : await getWorktreeResolver().resolve(worktree);
      const projectRoot = input.data.projectRoot ?? resolved?.projectRoot;
      if (!projectRoot) return badRequest(`${worktree} is not inside a git repository`);
      try {
        const state = await getPreviewController().ensure({ worktree: resolved?.worktree ?? worktree, projectRoot, key });
        return { status: 200, body: state };
      } catch (cause) {
        return failed(cause);
      }
    },
  },
  {
    method: 'POST',
    path: PREVIEW_PATHS.stop,
    handle: async ({ body }) => {
      const input = readBody(targetBodySchema.extend({ removeVolumes: z.boolean().optional() }), body);
      if ('failure' in input) return input.failure;
      try {
        await getPreviewController().stop(input.data.worktree, { removeVolumes: input.data.removeVolumes });
        return { status: 200, body: { ok: true, preview: getPreviewController().get(input.data.worktree) } };
      } catch (cause) {
        return failed(cause);
      }
    },
  },
  {
    method: 'POST',
    path: PREVIEW_PATHS.restart,
    handle: async ({ body }) => {
      const input = readBody(targetBodySchema, body);
      if ('failure' in input) return input.failure;
      try {
        return { status: 200, body: await getPreviewController().restart(input.data.worktree) };
      } catch (cause) {
        return failed(cause);
      }
    },
  },
  {
    method: 'GET',
    path: PREVIEW_PATHS.logs,
    handle: async ({ query }) => {
      const parsed = logsQuerySchema.safeParse(Object.fromEntries(query));
      if (!parsed.success) return badRequest(parsed.error.issues.map((issue) => issue.message).join('; '));
      try {
        return { status: 200, body: { logs: await getPreviewController().logs(parsed.data.worktree, parsed.data.tail) } };
      } catch (cause) {
        return failed(cause);
      }
    },
  },
];
