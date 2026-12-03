import { spawn } from 'node:child_process';
import { accessSync, constants as fsConstants, existsSync } from 'node:fs';
import path from 'node:path';

import { DEFAULT_EXEC_TIMEOUT_MS, DEFAULT_KIRI_BIN, EXEC_NOT_FOUND_EXIT_CODE, KIRI_APP_BIN } from './constants.ts';

export type ExecOutput = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

export type ExecOptions = {
  cwd?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
};

export type ExecFn = (bin: string, args: string[], options?: ExecOptions) => Promise<ExecOutput>;

export type BinLookup = {
  which: (name: string) => string | null;
  exists: (filePath: string) => boolean;
};

const isExecutable = (filePath: string): boolean => {
  try {
    accessSync(filePath, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
};

export const whichOnPath = (name: string, searchPath = process.env.PATH ?? ''): string | null => {
  for (const directory of searchPath.split(path.delimiter)) {
    if (!directory) continue;
    const candidate = path.join(directory, name);
    if (isExecutable(candidate)) return candidate;
  }
  return null;
};

const defaultLookup: BinLookup = { which: (name) => whichOnPath(name), exists: existsSync };

export const resolveKiriBin = (lookup: BinLookup = defaultLookup): string => {
  const onPath = lookup.which(DEFAULT_KIRI_BIN);
  if (onPath) return onPath;
  return lookup.exists(KIRI_APP_BIN) ? KIRI_APP_BIN : DEFAULT_KIRI_BIN;
};

export const defaultExec: ExecFn = (bin, args, options) => new Promise<ExecOutput>((resolve) => {
  const child = spawn(bin, args, {
    cwd: options?.cwd,
    env: { ...process.env, ...options?.env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  let settled = false;
  const settle = (output: ExecOutput): void => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    resolve(output);
  };
  const timer = setTimeout(() => child.kill('SIGKILL'), options?.timeoutMs ?? DEFAULT_EXEC_TIMEOUT_MS);
  timer.unref();
  child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
  child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
  child.on('error', (error: Error) => settle({ exitCode: EXEC_NOT_FOUND_EXIT_CODE, stdout: '', stderr: error.message }));
  child.on('close', (code: number | null) => settle({
    exitCode: code ?? 1,
    stdout: Buffer.concat(stdout).toString('utf8'),
    stderr: Buffer.concat(stderr).toString('utf8'),
  }));
});
