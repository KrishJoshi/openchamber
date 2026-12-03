import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, test } from 'node:test';

import type { GuestSessionEventRequest, JsonValue, ServiceMark, ServiceMarkTarget } from '@openchamber/sdk';

import { previewStateSchema } from '../../shared/preview-protocol.ts';
import { HarnessPreviewController } from './controller.ts';
import type { ExecFn, ExecOptions, ExecOutput } from './exec.ts';
import { pathKeyOf } from './kiri-compose.ts';
import { KiriStacks } from './kiri-stacks.ts';
import { createLimiter } from './limiter.ts';
import { readWorktreeManifest } from './manifest-reader.ts';
import { PreviewReconciler } from './reconciler.ts';
import { PreviewStore } from './store.ts';
import { PreviewSurfaces, type PreviewHostApi } from './surfaces.ts';
import { GitWorktrees } from './worktrees.ts';

type ExecCall = { bin: string; args: string[]; options?: ExecOptions };
type Respond = (call: ExecCall) => ExecOutput | undefined | Promise<ExecOutput | undefined>;

const OK: ExecOutput = { exitCode: 0, stdout: '', stderr: '' };
const KIRI = '/bin/kiri';
const IDLE_MS = 1_000;
const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const makeTempDir = (): string => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'harness-preview-test-')));
  tempDirs.push(dir);
  return dir;
};

const writeManifest = (worktree: string, manifest: Record<string, JsonValue>): void => {
  mkdirSync(path.join(worktree, '.harness'), { recursive: true });
  writeFileSync(path.join(worktree, '.harness/harness.json'), JSON.stringify(manifest));
};

const PREVIEW_MANIFEST = { version: 1, preview: { service: 'app', port: 3000, healthPath: '/health', readyTimeoutMs: 50 } };

const porcelain = (root: string, linked: string[]): string => [
  `worktree ${root}`, 'HEAD a', 'branch refs/heads/main', '',
  ...linked.flatMap((dir, index) => [`worktree ${dir}`, 'HEAD b', `branch refs/heads/wt-${index}`, '']),
].join('\n');

const setup = (options?: { manifest?: Record<string, JsonValue>; respond?: Respond; fetchStatus?: number }) => {
  const dataDir = makeTempDir();
  const root = makeTempDir();
  const wtA = makeTempDir();
  const wtB = makeTempDir();
  const manifest = options?.manifest ?? PREVIEW_MANIFEST;
  for (const dir of [root, wtA, wtB]) writeManifest(dir, manifest);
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
  const controller = new HarnessPreviewController({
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
    readManifest: readWorktreeManifest,
    limiter: createLimiter(2),
    now: () => clock.now,
    idleStopMs: IDLE_MS,
  });
  const reconciler = new PreviewReconciler(controller, new GitWorktrees(exec));
  const compose = (sub: string) => calls.filter((call) => call.bin === KIRI && call.args[0] === 'compose' && call.args.includes(sub));
  return { dataDir, root, wtA, wtB, linked, calls, compose, marks, instructions, events, clock, fetched, controller, reconciler };
};

const sessionEvent = (type: GuestSessionEventRequest['event']['type'], directory: string): GuestSessionEventRequest => ({
  v: 1,
  requestId: 'r',
  event: { id: 'e', type, at: 0, session: { id: 's', parentId: null }, project: { directory }, linked: [] },
});

describe('HarnessPreviewController', () => {
  test('ensure pulls quietly, then ups with exact argv and interpolation env, and reports the kiri URL', async () => {
    const s = setup();
    const key = pathKeyOf(s.wtA);
    const state = await s.controller.ensure({ worktree: s.wtA, projectRoot: s.root });

    const host = `app.harness-${key}.kiri.localhost`;
    assert.equal(state.status, 'running');
    assert.equal(state.url, `http://${host}`);
    const kiriCompose = s.calls.filter((call) => call.args[0] === 'compose');
    const subcommands = kiriCompose.map((call) => call.args[call.args.indexOf('--project-directory') + 2]);
    assert.deepEqual(subcommands, ['pull', 'up']);
    const [up] = s.compose('up');
    assert.deepEqual(up?.args, [
      'compose', '-p', `harness-${key}`,
      '-f', path.join(s.wtA, '.harness/compose.yaml'),
      '--project-directory', s.wtA,
      'up', '-d', '--wait',
    ]);
    assert.deepEqual(s.compose('pull')[0]?.args.slice(-3), ['pull', '--quiet', '--ignore-buildable']);
    assert.equal(up?.options?.cwd, s.wtA);
    assert.deepEqual(up?.options?.env, {
      HARNESS_ASK_KEY: key,
      HARNESS_PREVIEW_HOST: host,
      HARNESS_PROJECT_NAME: `harness-${key}`,
      HARNESS_PROJECT_KEY: pathKeyOf(s.root),
      HARNESS_KIRI_DOMAIN: 'kiri.localhost',
    });
    assert.deepEqual(s.fetched, [`http://${host}/health`]);
  });

  test('marks the worktree row, sets agent instructions and emits each state change', async () => {
    const s = setup();
    await s.controller.ensure({ worktree: s.wtA, projectRoot: s.root });

    const statuses = s.events.map((event) => previewStateSchema.parse(event).status);
    assert.deepEqual(statuses, ['starting', 'running']);
    const last = s.marks.at(-1);
    assert.deepEqual(last?.target, { directory: s.wtA });
    assert.equal(last?.mark?.tone, 'success');
    assert.match(last?.mark?.text ?? '', /http:\/\/app\.harness-/);
    const text = s.instructions.get(s.wtA) ?? '';
    assert.ok(text.length <= 4096);
    assert.match(text, /Preview URL: http:\/\/app\.harness-/);
    assert.match(text, /\/bin\/kiri compose -p harness-\w+ .* up -d --wait/);
    assert.match(text, /logs --no-color --tail 100 app/);
    assert.match(text, /HARNESS_PREVIEW_HOST=/);
  });

  test('a worktree without a preview manifest reports none and never touches kiri', async () => {
    const s = setup({ manifest: { version: 1, preview: null } });
    const state = await s.controller.ensure({ worktree: s.wtA, projectRoot: s.root });
    assert.equal(state.status, 'none');
    assert.equal(s.calls.filter((call) => call.bin === KIRI).length, 0);
    assert.deepEqual(s.controller.list(), []);
  });

  test('kiri unavailable reports an error without composing', async () => {
    const s = setup({ respond: (call) => (call.args[0] === 'engine' ? { exitCode: 127, stdout: '', stderr: 'ENOENT' } : undefined) });
    const state = await s.controller.ensure({ worktree: s.wtA, projectRoot: s.root });
    assert.equal(state.status, 'error');
    assert.match(state.error ?? '', /kiri is not installed or not running/);
    assert.equal(s.compose('up').length, 0);
  });

  test('up failure reports the reason and the service log tail', async () => {
    const s = setup({
      respond: (call) => {
        if (call.args.includes('up')) return { exitCode: 1, stdout: '', stderr: 'service app failed to start' };
        if (call.args.includes('logs')) return { exitCode: 0, stdout: 'app | boom: port in use\n', stderr: '' };
        return undefined;
      },
    });
    const state = await s.controller.ensure({ worktree: s.wtA, projectRoot: s.root });
    assert.equal(state.status, 'error');
    assert.match(state.error ?? '', /service app failed to start/);
    assert.match(state.error ?? '', /boom: port in use/);
    assert.deepEqual(s.compose('logs')[0]?.args.slice(-5), ['logs', '--no-color', '--tail', '40', 'app']);
    assert.equal(s.marks.at(-1)?.mark?.tone, 'error');
  });

  test('readiness timeout is an error', async () => {
    const s = setup({ fetchStatus: 503 });
    const state = await s.controller.ensure({ worktree: s.wtA, projectRoot: s.root });
    assert.equal(state.status, 'error');
    assert.match(state.error ?? '', /did not become ready within 50ms/);
  });

  test('per-project container DB: shared stack up once for two worktrees, override joins its network', async () => {
    const s = setup({
      manifest: { ...PREVIEW_MANIFEST, database: { kind: 'postgres', isolation: 'project', service: 'db', migrate: 'migrate' } },
    });
    const a = await s.controller.ensure({ worktree: s.wtA, projectRoot: s.root });
    const b = await s.controller.ensure({ worktree: s.wtB, projectRoot: s.root });
    assert.notEqual(a.url, b.url);

    const projectKey = pathKeyOf(s.root);
    const sharedUps = s.compose('up').filter((call) => call.args[2] === `harness-${projectKey}-shared`);
    assert.equal(sharedUps.length, 1);
    assert.deepEqual(sharedUps[0]?.args, [
      'compose', '-p', `harness-${projectKey}-shared`,
      '-f', path.join(s.wtA, '.harness/compose.shared.yaml'),
      '--project-directory', s.root,
      'up', '-d', '--wait',
    ]);
    const keyA = pathKeyOf(s.wtA);
    const overrideA = path.join(s.dataDir, 'previews', keyA, 'override.yaml');
    const upA = s.compose('up').find((call) => call.args[2] === `harness-${keyA}`);
    assert.deepEqual(upA?.args.slice(3, 7), ['-f', path.join(s.wtA, '.harness/compose.yaml'), '-f', overrideA]);
    assert.match(readFileSync(overrideA, 'utf8'), new RegExp(`name: "harness-${projectKey}-net"`));
    assert.equal(s.compose('exec').length, 1);
  });

  test('per-project file DB bind-mounts the shared data dir at /workspace/<dataPath>', async () => {
    const s = setup({
      manifest: { ...PREVIEW_MANIFEST, database: { kind: 'sqlite', isolation: 'project', dataPath: 'data/db' } },
    });
    await s.controller.ensure({ worktree: s.wtA, projectRoot: s.root });
    const override = readFileSync(path.join(s.dataDir, 'previews', pathKeyOf(s.wtA), 'override.yaml'), 'utf8');
    const hostPath = path.join(s.dataDir, 'projects', pathKeyOf(s.root), 'data', 'data/db');
    assert.match(override, new RegExp(`source: ${JSON.stringify(hostPath).replaceAll('/', '\\/')}`));
    assert.match(override, /target: "\/workspace\/data\/db"/);
    assert.ok(existsSync(hostPath));
  });

  test('stop downs without volumes; stop with removeVolumes tears down and clears the row', async () => {
    const s = setup();
    await s.controller.ensure({ worktree: s.wtA, projectRoot: s.root });
    await s.controller.stop(s.wtA);
    assert.equal(s.controller.get(s.wtA)?.status, 'stopped');
    await s.controller.stop(s.wtA, { removeVolumes: true });
    const downs = s.compose('down').map((call) => call.args.slice(call.args.indexOf('down')));
    assert.deepEqual(downs, [['down', '--remove-orphans'], ['down', '-v', '--remove-orphans']]);
    assert.equal(s.controller.get(s.wtA), null);
    assert.equal(s.marks.at(-1)?.mark, null);
    assert.equal(s.instructions.get(s.wtA), '');
  });

  test('never runs more than two compose ups at once', async () => {
    const releases: Array<() => void> = [];
    let activeUps = 0;
    let peakUps = 0;
    let upStarted: (() => void) | null = null;
    const nextUpStart = () => new Promise<void>((resolve) => { upStarted = resolve; });
    const s = setup({
      respond: async (call) => {
        if (!call.args.includes('up')) return undefined;
        activeUps += 1;
        peakUps = Math.max(peakUps, activeUps);
        upStarted?.();
        await new Promise<void>((resolve) => releases.push(resolve));
        activeUps -= 1;
        return OK;
      },
    });
    const extra = [makeTempDir(), makeTempDir()];
    for (const dir of extra) writeManifest(dir, PREVIEW_MANIFEST);
    const starts = [s.wtA, s.wtB, ...extra].map((worktree) => s.controller.ensure({ worktree, projectRoot: s.root }));
    while (activeUps < 2) await nextUpStart();
    for (let index = 0; index < starts.length; index += 1) {
      const queuedUp = index + 2 < starts.length ? nextUpStart() : null;
      releases.shift()?.();
      await queuedUp;
    }
    const states = await Promise.all(starts);
    assert.deepEqual(states.map((state) => state.status), ['running', 'running', 'running', 'running']);
    assert.equal(peakUps, 2);
  });
});

describe('PreviewReconciler', () => {
  test('lazily starts a linked worktree on turn-started, not on other events or the main checkout', async () => {
    const s = setup();
    await s.reconciler.handleSessionEvent(sessionEvent('turn-finished', s.wtA));
    await s.reconciler.handleSessionEvent(sessionEvent('turn-started', s.root));
    assert.equal(s.compose('up').length, 0);

    await s.reconciler.handleSessionEvent(sessionEvent('turn-started', s.wtA));
    assert.equal(s.compose('up').length, 1);
    assert.equal(s.controller.get(s.wtA)?.status, 'running');
    await s.reconciler.handleSessionEvent(sessionEvent('session-created', s.wtA));
    assert.equal(s.compose('up').length, 1);
  });

  test('discovers linked worktrees with a preview: instructions and an idle mark, no stack started', async () => {
    const s = setup();
    await s.controller.addProject(s.root);
    await s.reconciler.reconcile();
    assert.equal(s.compose('up').length, 0);
    assert.deepEqual(s.controller.list().map((state) => [state.worktree, state.status]), [[s.wtA, 'stopped'], [s.wtB, 'stopped']]);
    assert.ok(s.instructions.get(s.wtA));
    assert.equal(s.instructions.has(s.root), false);
  });

  test('stops stacks idle past the limit and keeps their volumes', async () => {
    const s = setup();
    await s.controller.ensure({ worktree: s.wtA, projectRoot: s.root });
    await s.controller.ensure({ worktree: s.wtB, projectRoot: s.root });
    s.clock.now += IDLE_MS / 2;
    await s.reconciler.handleSessionEvent(sessionEvent('turn-finished', s.wtB));
    s.clock.now += IDLE_MS / 2 + 1;
    await s.reconciler.reconcile();

    assert.equal(s.controller.get(s.wtA)?.status, 'stopped');
    assert.equal(s.controller.get(s.wtB)?.status, 'running');
    const downs = s.compose('down');
    assert.equal(downs.length, 1);
    assert.deepEqual(downs[0]?.args.slice(2, 3), [`harness-${pathKeyOf(s.wtA)}`]);
    assert.deepEqual(downs[0]?.args.slice(-2), ['down', '--remove-orphans']);
  });

  test('tears down stacks whose worktree was removed', async () => {
    const s = setup();
    await s.controller.ensure({ worktree: s.wtA, projectRoot: s.root });
    await s.controller.ensure({ worktree: s.wtB, projectRoot: s.root });
    s.linked.splice(s.linked.indexOf(s.wtB), 1);
    rmSync(s.wtB, { recursive: true, force: true });
    await s.reconciler.reconcile();

    assert.equal(s.controller.get(s.wtB), null);
    assert.equal(s.controller.get(s.wtA)?.status, 'running');
    const teardown = s.compose('down');
    assert.equal(teardown.length, 1);
    assert.deepEqual(teardown[0]?.args, ['compose', '-p', `harness-${pathKeyOf(s.wtB)}`, 'down', '-v', '--remove-orphans']);
    assert.equal(teardown[0]?.options?.cwd, undefined);
    assert.equal(s.instructions.get(s.wtB), '');
  });

  test('a failed worktree listing does not tear down worktrees that still exist', async () => {
    const s = setup({ respond: (call) => (call.bin === 'git' && call.args.includes('worktree') ? { exitCode: 128, stdout: '', stderr: 'boom' } : undefined) });
    await s.controller.ensure({ worktree: s.wtA, projectRoot: s.root });
    await s.reconciler.reconcile();
    assert.equal(s.controller.get(s.wtA)?.status, 'running');
    assert.equal(s.compose('down').length, 0);
  });

  test('restores tracked stacks from the data dir after a restart', async () => {
    const s = setup({ respond: (call) => (call.args.includes('ps') ? { exitCode: 0, stdout: 'app\n', stderr: '' } : undefined) });
    await s.controller.ensure({ worktree: s.wtA, projectRoot: s.root });
    const reborn = new HarnessPreviewController({
      stacks: new KiriStacks({
        dataDir: s.dataDir, kiriBin: KIRI, exec: async () => ({ exitCode: 0, stdout: 'app\n', stderr: '' }),
        fetchFn: fetch, sleep: async () => undefined, resolveDomain: async () => 'kiri.localhost',
      }),
      surfaces: new PreviewSurfaces({
        setMark: async () => ({ saved: true }), setInstructions: async () => ({ saved: true }), emit: async () => ({ delivered: true }),
      }),
      store: new PreviewStore(s.dataDir),
      readManifest: readWorktreeManifest,
      limiter: createLimiter(2),
      now: () => s.clock.now,
    });
    await reborn.restore();
    assert.equal(reborn.get(s.wtA)?.status, 'running');
    assert.deepEqual(reborn.knownProjects(), [s.root]);
  });
});
