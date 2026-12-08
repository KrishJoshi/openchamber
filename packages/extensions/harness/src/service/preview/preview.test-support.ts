import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { GuestSessionEventRequest, JsonValue, ServiceMark, ServiceMarkTarget } from '@openchamber/sdk';

import { HarnessPreviewController } from './controller.ts';
import type { ExecFn, ExecOptions, ExecOutput } from './exec.ts';
import { KiriStacks } from './kiri-stacks.ts';
import { createLimiter } from './limiter.ts';
import { type ReadManifest, readWorktreeManifest } from './manifest-reader.ts';
import { PreviewReconciler } from './reconciler.ts';
import { PreviewStore } from './store.ts';
import { PreviewSurfaces, type PreviewHostApi } from './surfaces.ts';
import { GitWorktrees } from './worktrees.ts';

export type ExecCall = { bin: string; args: string[]; options?: ExecOptions };
export type Respond = (call: ExecCall) => ExecOutput | undefined | Promise<ExecOutput | undefined>;

export const OK: ExecOutput = { exitCode: 0, stdout: '', stderr: '' };
export const KIRI = '/bin/kiri';
export const IDLE_MS = 1_000;
const tempDirs: string[] = [];

export const cleanupTempDirs = (): void => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
};

export const makeTempDir = (): string => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'harness-preview-test-')));
  tempDirs.push(dir);
  return dir;
};

export const writeManifest = (worktree: string, manifest: Record<string, JsonValue>): void => {
  mkdirSync(path.join(worktree, '.harness'), { recursive: true });
  writeFileSync(path.join(worktree, '.harness/harness.json'), JSON.stringify(manifest));
};

export const PREVIEW_MANIFEST = { version: 1, preview: { service: 'app', port: 3000, healthPath: '/health', readyTimeoutMs: 50 } };

export const porcelain = (root: string, linked: string[]): string => [
  `worktree ${root}`, 'HEAD a', 'branch refs/heads/main', '',
  ...linked.flatMap((dir, index) => [`worktree ${dir}`, 'HEAD b', `branch refs/heads/wt-${index}`, '']),
].join('\n');

export type SetupOptions = {
  manifest?: Record<string, JsonValue> | null;
  respond?: Respond;
  fetchStatus?: number;
  isManaged?: (worktree: string) => boolean;
  readManifest?: (dataDir: string) => ReadManifest;
};

export const setup = (options?: SetupOptions) => {
  const dataDir = makeTempDir();
  const root = makeTempDir();
  const wtA = makeTempDir();
  const wtB = makeTempDir();
  const manifest = options?.manifest === undefined ? PREVIEW_MANIFEST : options.manifest;
  if (manifest) for (const dir of [root, wtA, wtB]) writeManifest(dir, manifest);
  const linked = [wtA, wtB];
  const calls: ExecCall[] = [];
  const exec: ExecFn = async (bin, args, execOptions) => {
    const call = { bin, args, options: execOptions };
    calls.push(call);
    const custom = await options?.respond?.(call);
    if (custom) return custom;
    if (bin === 'git' && args.includes('worktree')) return { ...OK, stdout: porcelain(root, linked) };
    if (bin === 'git' && args.includes('--show-toplevel')) return { ...OK, stdout: `${args[1]}\n` };
    return OK;
  };
  const marks: Array<{ target: ServiceMarkTarget; mark: ServiceMark | null }> = [];
  const instructions = new Map<string, string>();
  const events: JsonValue[] = [];
  const host: PreviewHostApi = {
    setMark: async (target, mark) => {
      marks.push({ target, mark });
      return { saved: true };
    },
    setInstructions: async (directory, text) => {
      if (directory) instructions.set(directory, text);
      return { saved: true };
    },
    emit: async (_topic, data) => {
      events.push(data ?? null);
      return { delivered: true };
    },
  };
  const clock = { now: 1_000 };
  const fetched: string[] = [];
  const fetchFn: typeof fetch = async (input) => {
    fetched.push(String(input));
    return new Response('', { status: options?.fetchStatus ?? 200 });
  };
  const makeController = () => new HarnessPreviewController({
    stacks: new KiriStacks({
      dataDir,
      kiriBin: KIRI,
      exec,
      fetchFn,
      sleep: async (ms) => { clock.now += ms; },
      resolveDomain: async () => 'kiri.localhost',
    }),
    surfaces: new PreviewSurfaces(host),
    store: new PreviewStore(dataDir),
    readManifest: options?.readManifest?.(dataDir) ?? readWorktreeManifest,
    limiter: createLimiter(2),
    now: () => clock.now,
    idleStopMs: IDLE_MS,
    isManaged: options?.isManaged,
  });
  const controller = makeController();
  const reconciler = new PreviewReconciler(controller, new GitWorktrees(exec));
  const compose = (sub: string) => calls.filter((call) => call.bin === KIRI && call.args[0] === 'compose' && call.args.includes(sub));
  return { dataDir, root, wtA, wtB, linked, calls, compose, marks, instructions, events, clock, fetched, controller, reconciler, makeController };
};

export const sessionEvent = (type: GuestSessionEventRequest['event']['type'], directory: string): GuestSessionEventRequest => ({
  v: 1,
  requestId: 'r',
  event: { id: 'e', type, at: 0, session: { id: 's', parentId: null }, project: { directory }, linked: [] },
});
