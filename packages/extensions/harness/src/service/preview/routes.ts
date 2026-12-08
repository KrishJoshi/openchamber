import { z } from 'zod';

import { PREVIEW_PATHS, type PreviewState } from '../../shared/preview-protocol.ts';
import type { Route, RouteResult } from '../router.ts';
import { PREVIEW_ROUTE_SETTLE_MS } from './constants.ts';
import { storedSetupService } from '../stored-setup/instance.ts';
import { getPreviewController, getWorktreeResolver } from './contract.ts';
import { describeError } from './errors.ts';
import { canonicalPath } from './worktrees.ts';

const absolutePath = z.string().trim().min(1).refine((value) => value.startsWith('/'), 'must be an absolute path');

const ensureBodySchema = z.object({ worktree: absolutePath, projectRoot: absolutePath.optional(), key: z.string().trim().min(1).optional() });
const targetBodySchema = z.object({ worktree: z.string().trim().min(1) });
const listQuerySchema = z.object({ directory: absolutePath.optional() });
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

const target = (worktreeOrKey: string): string => (worktreeOrKey.startsWith('/') ? canonicalPath(worktreeOrKey) : worktreeOrKey);

const isInside = (directory: string, worktree: string): boolean => directory === worktree || directory.startsWith(`${worktree}/`);

const settleWithin = async <T>(work: Promise<T>, ms = PREVIEW_ROUTE_SETTLE_MS): Promise<{ done: true; value: T } | { done: false }> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<{ done: false }>((resolve) => {
    timer = setTimeout(() => resolve({ done: false }), ms);
  });
  try {
    return await Promise.race([work.then((value) => ({ done: true as const, value })), timeout]);
  } finally {
    clearTimeout(timer);
  }
};

const inBackground = <T>(what: string, work: Promise<T>): Promise<T> => {
  work.catch((cause: unknown) => console.error(`[harness] ${what} failed: ${describeError(cause)}`));
  return work;
};

const currentState = (worktreeOrKey: string, fallback: PreviewState | null = null): RouteResult => {
  const state = getPreviewController().get(worktreeOrKey) ?? fallback;
  return state ? { status: 200, body: state } : { status: 404, body: { error: `No preview is tracked for ${worktreeOrKey}` } };
};

export const previewRoutes: readonly Route[] = [
  {
    method: 'GET',
    path: PREVIEW_PATHS.list,
    handle: ({ query }) => {
      const parsed = listQuerySchema.safeParse(Object.fromEntries(query));
      if (!parsed.success) return badRequest(parsed.error.issues.map((issue) => issue.message).join('; '));
      const previews = getPreviewController().list();
      const directory = parsed.data.directory ? canonicalPath(parsed.data.directory) : null;
      if (!directory) return { status: 200, body: { previews } };
      const matches = previews.filter((preview) => isInside(directory, preview.worktree));
      return { status: 200, body: { previews: matches.sort((left, right) => right.worktree.length - left.worktree.length) } };
    },
  },
  {
    method: 'POST',
    path: PREVIEW_PATHS.ensure,
    handle: async ({ host, body }) => {
      const input = readBody(ensureBodySchema, body);
      if ('failure' in input) return input.failure;
      const worktree = canonicalPath(input.data.worktree);
      const { key } = input.data;
      const resolved = input.data.projectRoot ? null : await getWorktreeResolver().resolve(worktree);
      const projectRoot = input.data.projectRoot ?? resolved?.projectRoot;
      if (!projectRoot) return badRequest(`${worktree} is not inside a git repository`);
      await storedSetupService(host).dropRepoDuplicates(projectRoot)
        .catch((cause: unknown) => console.error(`[harness] dropping the repository's duplicate setup commands failed: ${describeError(cause)}`));
      try {
        const work = inBackground('preview ensure', getPreviewController().ensure({ worktree: resolved?.worktree ?? worktree, projectRoot, key }));
        const settled = await settleWithin(work);
        return settled.done ? { status: 200, body: settled.value } : currentState(key ?? worktree);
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
      const worktree = target(input.data.worktree);
      try {
        await settleWithin(inBackground('preview stop', getPreviewController().stop(worktree, { removeVolumes: input.data.removeVolumes })));
        return { status: 200, body: { ok: true, preview: getPreviewController().get(worktree) } };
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
      const worktree = target(input.data.worktree);
      try {
        const settled = await settleWithin(inBackground('preview restart', getPreviewController().restart(worktree)));
        return settled.done ? { status: 200, body: settled.value } : currentState(worktree);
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
        return { status: 200, body: { logs: await getPreviewController().logs(target(parsed.data.worktree), parsed.data.tail) } };
      } catch (cause) {
        return failed(cause);
      }
    },
  },
];
