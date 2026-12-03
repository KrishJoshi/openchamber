import assert from 'node:assert/strict';
import { symlinkSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, test } from 'node:test';

import { PREVIEW_PATHS, previewListSchema, previewStateSchema } from '../../shared/preview-protocol.ts';
import type { RouteContext } from '../router.ts';
import { PREVIEW_ROUTE_SETTLE_MS } from './constants.ts';
import { registerPreviewController, registerWorktreeResolver } from './contract.ts';
import { pathKeyOf } from './kiri-compose.ts';
import { cleanupTempDirs, makeTempDir, OK, sessionEvent, setup } from './preview.test-support.ts';
import { previewRoutes } from './routes.ts';
import { PreviewStore } from './store.ts';
import { samePath } from './worktrees.ts';

afterEach(cleanupTempDirs);

const aliasOf = (target: string): string => {
  const alias = path.join(makeTempDir(), 'alias');
  symlinkSync(target, alias);
  return alias;
};

const holdUps = () => {
  const releases: Array<() => void> = [];
  return {
    respond: async (call: { args: string[] }) => {
      if (!call.args.includes('up')) return undefined;
      await new Promise<void>((resolve) => releases.push(resolve));
      return OK;
    },
    releaseAll: () => {
      for (const release of releases.splice(0)) release();
    },
  };
};

const route = (method: string, routePath: string) => {
  const found = previewRoutes.find((entry) => entry.method === method && entry.path === routePath);
  if (!found) throw new Error(`no route ${method} ${routePath}`);
  return found;
};

const context = (body: string, query = new URLSearchParams()): RouteContext => ({
  host: undefined as never,
  version: 'test',
  body,
  query,
});

const waitFor = async (predicate: () => boolean): Promise<void> => {
  for (let attempt = 0; attempt < 200 && !predicate(); attempt += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(predicate());
};

describe('preview path canonicalisation', () => {
  test('an aliased worktree path keys the same preview as its real path', async () => {
    const s = setup();
    const viaAlias = await s.controller.ensure({ worktree: aliasOf(s.wtA), projectRoot: aliasOf(s.root) });
    const viaReal = await s.controller.ensure({ worktree: s.wtA, projectRoot: s.root });

    assert.equal(viaAlias.worktree, s.wtA);
    assert.equal(viaAlias.projectRoot, s.root);
    assert.equal(viaAlias.key, pathKeyOf(s.wtA));
    assert.equal(viaReal.key, viaAlias.key);
    assert.equal(s.controller.list().length, 1);
    assert.equal(s.compose('up').length, 1);
    assert.deepEqual(s.controller.knownProjects(), [s.root]);
  });

  test('restore collapses aliased duplicates and setup-owned stacks, tearing down their stale stacks', async () => {
    const managed = makeTempDir();
    const s = setup({ isManaged: (worktree) => samePath(worktree, managed) });
    const alias = aliasOf(s.wtA);
    await new PreviewStore(s.dataDir).save({
      projects: [aliasOf(s.root)],
      previews: [
        { key: pathKeyOf(alias), worktree: alias, projectRoot: s.root, status: 'stopped', lastActivityAt: 1 },
        { key: pathKeyOf(s.wtA), worktree: s.wtA, projectRoot: s.root, status: 'stopped', lastActivityAt: 1 },
        { key: pathKeyOf(managed), worktree: managed, projectRoot: s.root, status: 'running', lastActivityAt: 1 },
      ],
    });
    const reborn = s.makeController();
    await reborn.restore();

    assert.deepEqual(reborn.list().map((state) => [state.worktree, state.key]), [[s.wtA, pathKeyOf(s.wtA)]]);
    assert.deepEqual(reborn.knownProjects(), [s.root]);
    const tornDown = () => s.compose('down').map((call) => call.args[2]);
    await waitFor(() => tornDown().length === 2);
    assert.deepEqual(tornDown().sort(), [`harness-${pathKeyOf(alias)}`, `harness-${pathKeyOf(managed)}`].sort());
    assert.ok(s.compose('down').every((call) => call.args.includes('-v')));
  });
});

describe('setup-owned worktrees', () => {
  test('are never autostarted or discovered; the setup validator ensures them explicitly', async () => {
    const s = setup({ isManaged: (worktree) => samePath(worktree, s.wtA) });
    await s.reconciler.handleSessionEvent(sessionEvent('session-created', s.wtA));
    await s.reconciler.handleSessionEvent(sessionEvent('turn-started', s.wtA));
    assert.equal(s.compose('up').length, 0);

    await s.controller.addProject(s.root);
    await s.reconciler.reconcile();
    assert.deepEqual(s.controller.list().map((state) => state.worktree), [s.wtB]);

    const state = await s.controller.ensure({ worktree: s.wtA, projectRoot: s.root });
    assert.equal(state.status, 'running');
  });
});

describe('preview routes', () => {
  test('ensure answers within the settle window with a starting state while the stack keeps coming up', async () => {
    const held = holdUps();
    const s = setup({ respond: held.respond });
    registerPreviewController(s.controller);
    registerWorktreeResolver({ resolve: async () => null });
    const startedAt = Date.now();
    const result = await route('POST', PREVIEW_PATHS.ensure).handle(context(JSON.stringify({ worktree: aliasOf(s.wtA), projectRoot: s.root })));
    const elapsed = Date.now() - startedAt;

    assert.ok(elapsed < PREVIEW_ROUTE_SETTLE_MS + 1_000, `took ${elapsed}ms`);
    assert.equal(result.status, 200);
    const state = previewStateSchema.parse(result.body);
    assert.equal(state.status, 'starting');
    assert.equal(state.worktree, s.wtA);

    held.releaseAll();
    await waitFor(() => s.controller.get(s.wtA)?.status === 'running');
  });

  test('restart answers with a starting state and leaves the stack restarting in the background', async () => {
    const held = holdUps();
    const s = setup({ respond: held.respond });
    registerPreviewController(s.controller);
    const first = s.controller.ensure({ worktree: s.wtA, projectRoot: s.root });
    await waitFor(() => s.compose('up').length === 1);
    held.releaseAll();
    await first;

    const result = await route('POST', PREVIEW_PATHS.restart).handle(context(JSON.stringify({ worktree: s.wtA })));
    assert.equal(previewStateSchema.parse(result.body).status, 'starting');
    await waitFor(() => s.compose('up').length === 2);
    assert.equal(s.compose('down').length, 1);
    held.releaseAll();
    await waitFor(() => s.controller.get(s.wtA)?.status === 'running');
  });

  test('list filtered by an aliased directory returns the innermost canonical match', async () => {
    const s = setup();
    registerPreviewController(s.controller);
    await s.controller.ensure({ worktree: s.wtA, projectRoot: s.root });
    await s.controller.ensure({ worktree: s.wtB, projectRoot: s.root });
    const query = new URLSearchParams({ directory: path.join(aliasOf(s.wtA), 'src') });
    const result = await route('GET', PREVIEW_PATHS.list).handle(context('', query));
    assert.deepEqual(previewListSchema.parse(result.body).previews.map((state) => state.worktree), [s.wtA]);
  });
});
