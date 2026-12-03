import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { KIRI_APP_BIN } from './constants.ts';
import { resolveKiriBin } from './exec.ts';
import {
  askKeyOf,
  buildComposeArgs,
  buildSharedDbOverride,
  buildSharedFileDbOverride,
  detectKiriDomain,
  pathKeyOf,
  waitForPreviewReady,
} from './kiri-compose.ts';
import { createLimiter } from './limiter.ts';
import { parseWorktreeList } from './worktrees.ts';

const fetchAnswering = (statuses: number[]): typeof fetch => {
  let call = 0;
  return async () => new Response('', { status: statuses[Math.min(call++, statuses.length - 1)] });
};

describe('kiri compose helpers', () => {
  test('askKeyOf keeps the first 12 lowercase alphanumerics', () => {
    assert.equal(askKeyOf('0A1B2C3D-4E5F-6789'), '0a1b2c3d4e5f');
  });

  test('pathKeyOf is a stable, DNS-safe 12-char key that differs per worktree', () => {
    const first = pathKeyOf('/repo/.worktrees/a');
    assert.match(first, /^[a-f0-9]{12}$/);
    assert.equal(pathKeyOf('/repo/.worktrees/a'), first);
    assert.notEqual(pathKeyOf('/repo/.worktrees/b'), first);
  });

  test('buildComposeArgs orders -p, -f..., --project-directory, then the subcommand', () => {
    assert.deepEqual(
      buildComposeArgs({ projectName: 'p', composeFiles: ['/a.yaml', '/b.yaml'], projectDirectory: '/wt' }, ['up']),
      ['compose', '-p', 'p', '-f', '/a.yaml', '-f', '/b.yaml', '--project-directory', '/wt', 'up'],
    );
  });

  test('shared DB override keeps the default network and joins the external one', () => {
    const yaml = buildSharedDbOverride('app', 'harness-abc-net');
    assert.match(yaml, /- default/);
    assert.match(yaml, /external: true/);
    assert.match(yaml, /name: "harness-abc-net"/);
  });

  test('shared file DB override bind-mounts the host path', () => {
    const yaml = buildSharedFileDbOverride('app', '/data/x', '/workspace/x');
    assert.match(yaml, /source: "\/data\/x"/);
    assert.match(yaml, /target: "\/workspace\/x"/);
  });

  test('resolveKiriBin prefers PATH, then the Kiri.app binary, then bare kiri', () => {
    assert.equal(resolveKiriBin({ which: () => '/usr/local/bin/kiri', exists: () => true }), '/usr/local/bin/kiri');
    assert.equal(resolveKiriBin({ which: () => null, exists: (file) => file === KIRI_APP_BIN }), KIRI_APP_BIN);
    assert.equal(resolveKiriBin({ which: () => null, exists: () => false }), 'kiri');
  });
});

describe('detectKiriDomain', () => {
  test('uses kiri.local when the probe host resolves', async () => {
    const probed: string[] = [];
    const domain = await detectKiriDomain(async (host) => {
      probed.push(host);
      return true;
    });
    assert.equal(domain, 'kiri.local');
    assert.deepEqual(probed, ['harness-probe.kiri.local']);
  });

  test('falls back to kiri.localhost when kiri.local does not resolve', async () => {
    assert.equal(await detectKiriDomain(async () => false), 'kiri.localhost');
  });

  test('falls back to kiri.localhost when the probe never answers', async () => {
    assert.equal(await detectKiriDomain(() => new Promise<boolean>(() => undefined), 1), 'kiri.localhost');
  });
});

describe('waitForPreviewReady', () => {
  test('any status below 500 is ready', async () => {
    let clock = 0;
    const ready = await waitForPreviewReady({
      url: 'http://x',
      timeoutMs: 10_000,
      fetchFn: fetchAnswering([503, 502, 404]),
      sleep: async (ms) => { clock += ms; },
      now: () => clock,
      pollMs: 1_000,
    });
    assert.equal(ready, true);
    assert.equal(clock, 2_000);
  });

  test('gives up at the deadline', async () => {
    let clock = 0;
    const ready = await waitForPreviewReady({
      url: 'http://x',
      timeoutMs: 3_000,
      fetchFn: fetchAnswering([503]),
      sleep: async (ms) => { clock += ms; },
      now: () => clock,
      pollMs: 1_000,
    });
    assert.equal(ready, false);
    assert.equal(clock, 3_000);
  });
});

describe('git worktree list parsing', () => {
  test('reads paths, branches and bare entries', () => {
    const entries = parseWorktreeList([
      'worktree /repo', 'HEAD abc', 'branch refs/heads/main', '',
      'worktree /repo/.wt/a', 'HEAD def', 'branch refs/heads/feat/a', '',
      'worktree /repo/.wt/b', 'HEAD 123', 'detached', '',
    ].join('\n'));
    assert.deepEqual(entries, [
      { path: '/repo', branch: 'main', bare: false },
      { path: '/repo/.wt/a', branch: 'feat/a', bare: false },
      { path: '/repo/.wt/b', branch: null, bare: false },
    ]);
  });
});

describe('createLimiter', () => {
  test('never runs more than the cap at once and runs every task', async () => {
    const limit = createLimiter(2);
    const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
    let active = 0;
    let peak = 0;
    const releases: Array<() => void> = [];
    const tasks = Array.from({ length: 5 }, (_, index) => limit(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise<void>((resolve) => releases.push(resolve));
      active -= 1;
      return index;
    }));
    await settle();
    assert.equal(active, 2);
    while (releases.length > 0) {
      releases.shift()?.();
      await settle();
      assert.ok(active <= 2);
    }
    assert.deepEqual(await Promise.all(tasks), [0, 1, 2, 3, 4]);
    assert.equal(peak, 2);
  });
});
