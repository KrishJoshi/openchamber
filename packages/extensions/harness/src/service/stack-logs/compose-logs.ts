import { existsSync } from 'node:fs';

import type { ComposeService } from '../../shared/logs-protocol.ts';
import type { PreviewStackTarget } from '../preview/contract.ts';
import { execFailureText } from '../preview/kiri-compose.ts';
import type { ExecFn } from '../preview/exec.ts';
import { GIT_BIN } from '../preview/constants.ts';
import { parseComposeLogs, parseComposePs, type ParsedLine } from './compose-output.ts';
import { LOGS_GIT_TIMEOUT_MS, LOGS_PS_TIMEOUT_MS } from './constants.ts';

export type LogsFetch = {
  service?: string;
  since?: string;
  tail: number;
  timeoutMs: number;
};

const runCompose = (exec: ExecFn, stack: PreviewStackTarget, sub: string[], timeoutMs: number) => exec(
  stack.kiriBin,
  [...stack.composeArgs, ...sub],
  { cwd: existsSync(stack.cwd) ? stack.cwd : undefined, env: stack.env, timeoutMs },
);

export const composeLogsArgs = (fetch: LogsFetch): string[] => [
  'logs', '--no-color', '--timestamps',
  ...(fetch.since ? ['--since', fetch.since] : []),
  '--tail', String(fetch.tail),
  ...(fetch.service ? [fetch.service] : []),
];

export const readComposeLogs = async (exec: ExecFn, stack: PreviewStackTarget, fetch: LogsFetch): Promise<ParsedLine[]> => {
  const result = await runCompose(exec, stack, composeLogsArgs(fetch), fetch.timeoutMs);
  if (result.exitCode !== 0 && !result.stdout.trim()) throw new Error(`kiri compose logs failed: ${execFailureText(result)}`);
  return parseComposeLogs(result.stdout, stack.projectName);
};

export const readComposeServices = async (exec: ExecFn, stack: PreviewStackTarget): Promise<{ services: ComposeService[]; error: string | null }> => {
  const result = await runCompose(exec, stack, ['ps', '-a', '--format', 'json'], LOGS_PS_TIMEOUT_MS);
  if (result.exitCode !== 0) return { services: [], error: `kiri compose ps failed: ${execFailureText(result)}` };
  try {
    return { services: parseComposePs(result.stdout), error: null };
  } catch {
    return { services: [], error: 'kiri compose ps returned unreadable JSON' };
  }
};

export const readBranch = async (exec: ExecFn, worktree: string): Promise<string | null> => {
  if (!existsSync(worktree)) return null;
  const result = await exec(GIT_BIN, ['-C', worktree, 'rev-parse', '--abbrev-ref', 'HEAD'], { timeoutMs: LOGS_GIT_TIMEOUT_MS }).catch(() => null);
  const branch = result?.exitCode === 0 ? result.stdout.trim() : '';
  return branch || null;
};
