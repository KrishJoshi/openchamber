import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';

import {
  PATH_MARKER_END,
  PATH_MARKER_START,
  SETUP_GIT_TIMEOUT_MS,
  SETUP_LOGIN_SHELL_FALLBACK,
  SETUP_LOGIN_SHELL_TIMEOUT_MS,
  SETUP_OUTPUT_MAX_CHARS,
} from './constants.ts';

export type CommandResult = { exitCode: number | null; output: string; timedOut: boolean };

export type CommandRequest = {
  command: string;
  args?: readonly string[];
  cwd: string;
  env?: Record<string, string>;
  timeoutMs: number;
};

export type CommandRunner = (request: CommandRequest) => Promise<CommandResult>;

export const tailText = (text: string, max: number): string => (text.length <= max ? text : `…${text.slice(-max)}`);

export const mergePath = (...sources: Array<string | null | undefined>): string => {
  const seen = new Set<string>();
  for (const source of sources) {
    for (const dir of (source ?? '').split(path.delimiter)) {
      if (dir) seen.add(dir);
    }
  }
  return [...seen].join(path.delimiter);
};

const readLoginShellPath = (): string | null => {
  const shell = process.env.SHELL || SETUP_LOGIN_SHELL_FALLBACK;
  const script = `printf '%s%s%s' '${PATH_MARKER_START}' "$PATH" '${PATH_MARKER_END}'`;
  const result = spawnSync(shell, ['-ilc', script], { encoding: 'utf8', timeout: SETUP_LOGIN_SHELL_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'ignore'] });
  if (result.status !== 0 || !result.stdout) return null;
  const start = result.stdout.lastIndexOf(PATH_MARKER_START);
  const end = result.stdout.lastIndexOf(PATH_MARKER_END);
  if (start < 0 || end <= start) return null;
  return result.stdout.slice(start + PATH_MARKER_START.length, end).trim() || null;
};

let resolvedPath: string | null = null;

const commandPath = (): string => {
  resolvedPath ??= mergePath(readLoginShellPath(), process.env.PATH);
  return resolvedPath;
};

export const runCommand: CommandRunner = (request) => new Promise((resolve) => {
  const child = spawn(request.args ? request.command : 'sh', request.args ? [...request.args] : ['-c', request.command], {
    cwd: request.cwd,
    env: { ...process.env, PATH: commandPath(), ...request.env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  let timedOut = false;
  const append = (chunk: Buffer) => {
    output = tailText(output + chunk.toString('utf8'), SETUP_OUTPUT_MAX_CHARS);
  };
  child.stdout.on('data', append);
  child.stderr.on('data', append);
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill('SIGKILL');
  }, request.timeoutMs);
  child.on('error', (error) => {
    clearTimeout(timer);
    resolve({ exitCode: null, output: `${output}${error.message}`, timedOut });
  });
  child.on('close', (code) => {
    clearTimeout(timer);
    resolve({ exitCode: code, output, timedOut });
  });
});

export const gitRunner = (run: CommandRunner) => async (args: readonly string[], cwd: string, env?: Record<string, string>): Promise<string> => {
  const result = await run({ command: 'git', args, cwd, env, timeoutMs: SETUP_GIT_TIMEOUT_MS });
  if (result.exitCode !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.output.trim() || `exit ${result.exitCode}`}`);
  return result.output.trim();
};

export type Git = ReturnType<typeof gitRunner>;
