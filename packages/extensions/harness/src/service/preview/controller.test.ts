import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, test } from 'node:test';

import { previewStateSchema } from '../../shared/preview-protocol.ts';
import { pathKeyOf } from './kiri-compose.ts';
import { cleanupTempDirs, KIRI, makeTempDir, OK, PREVIEW_MANIFEST, setup, writeManifest } from './preview.test-support.ts';

afterEach(cleanupTempDirs);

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
