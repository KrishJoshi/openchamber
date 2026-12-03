import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { afterEach, describe, test } from 'node:test';

import { HarnessPreviewController } from './controller.ts';
import { pathKeyOf } from './kiri-compose.ts';
import { KiriStacks } from './kiri-stacks.ts';
import { createLimiter } from './limiter.ts';
import { readWorktreeManifest } from './manifest-reader.ts';
import { cleanupTempDirs, IDLE_MS, KIRI, sessionEvent, setup } from './preview.test-support.ts';
import { PreviewStore } from './store.ts';
import { PreviewSurfaces } from './surfaces.ts';

afterEach(cleanupTempDirs);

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
