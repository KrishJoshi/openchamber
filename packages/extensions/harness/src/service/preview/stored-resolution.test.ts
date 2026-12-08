import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { StoredSetups } from '../stored-setup/store.ts';
import { buildHarnessMountOverride } from './harness-mount.ts';
import { createManifestResolver } from './manifest-reader.ts';
import { cleanupTempDirs, KIRI, makeTempDir, OK, PREVIEW_MANIFEST, setup, writeManifest } from './preview.test-support.ts';

afterEach(cleanupTempDirs);

const COMPOSE = 'services:\n  app:\n    image: node:22\n    volumes:\n      - .:/workspace\n';

const storeSetup = async (dataDir: string, projectRoot: string, extra: Record<string, string> = {}): Promise<StoredSetups> => {
  const store = new StoredSetups(dataDir);
  await store.save({
    projectRoot,
    savedAt: 1,
    source: { kind: 'setup', branch: 'main', commit: 'abc' },
    files: { '.harness/harness.json': JSON.stringify(PREVIEW_MANIFEST), '.harness/compose.yaml': COMPOSE, ...extra },
    databaseIsolation: null,
    config: { version: 1 },
    personal: { commands: [], actionIds: [] },
    savedToRepo: null,
  });
  return store;
};

describe('manifest resolution', () => {
  test('prefers the worktree\'s own valid manifest over the stored setup', async () => {
    const dataDir = makeTempDir();
    const root = makeTempDir();
    const worktree = makeTempDir();
    writeManifest(worktree, { ...PREVIEW_MANIFEST, preview: { ...PREVIEW_MANIFEST.preview, port: 4000 } });
    const resolve = createManifestResolver(await storeSetup(dataDir, root));
    const read = await resolve(worktree, root);
    expect(read).toMatchObject({ source: 'worktree', filesRoot: worktree, mountHarnessDir: null, manifest: { preview: { port: 4000 } } });
  });

  test('falls back to the stored setup when the worktree has no manifest or an invalid one', async () => {
    const dataDir = makeTempDir();
    const root = makeTempDir();
    const bare = makeTempDir();
    const broken = makeTempDir();
    mkdirSync(path.join(broken, '.harness'), { recursive: true });
    writeFileSync(path.join(broken, '.harness/harness.json'), '{ nope');
    const store = await storeSetup(dataDir, root);
    const resolve = createManifestResolver(store);
    for (const worktree of [bare, broken]) {
      expect(await resolve(worktree, root)).toMatchObject({ source: 'stored', filesRoot: store.filesRootOf(root), mountHarnessDir: null, manifest: { preview: { port: 3000 } } });
    }
  });

  test('reports the worktree error when there is no stored setup either', async () => {
    const root = makeTempDir();
    const broken = makeTempDir();
    mkdirSync(path.join(broken, '.harness'), { recursive: true });
    writeFileSync(path.join(broken, '.harness/harness.json'), '{ nope');
    const resolve = createManifestResolver(new StoredSetups(makeTempDir()));
    expect(await resolve(broken, root)).toEqual({ manifest: null, error: '.harness/harness.json is not valid JSON' });
    expect(await resolve(makeTempDir(), root)).toEqual({ manifest: null, error: null });
  });

  test('mounts the stored .harness directory only when the setup carries files beyond the manifest and compose files', async () => {
    const dataDir = makeTempDir();
    const root = makeTempDir();
    const store = await storeSetup(dataDir, root, { '.harness/fake-credentials.json': '{}' });
    const read = await createManifestResolver(store)(makeTempDir(), root);
    expect(read).toMatchObject({ source: 'stored', mountHarnessDir: path.join(store.filesRootOf(root), '.harness') });
  });
});

describe('stored setup previews', () => {
  test('a worktree without .harness runs the stored compose file with --project-directory pointing at the worktree', async () => {
    const harness = setup({ manifest: null, readManifest: (dataDir) => createManifestResolver(new StoredSetups(dataDir)) });
    const filesRoot = (await storeSetup(harness.dataDir, harness.root)).filesRootOf(harness.root);
    const state = await harness.controller.ensure({ worktree: harness.wtA, projectRoot: harness.root });
    expect(state.status).toBe('running');
    const up = harness.compose('up')[0];
    const composeFile = path.join(filesRoot, '.harness/compose.yaml');
    expect(up?.args).toEqual(['compose', '-p', expect.stringMatching(/^harness-/), '-f', composeFile, '--project-directory', harness.wtA, 'up', '-d', '--wait']);
    expect(up?.options?.cwd).toBe(harness.wtA);
    const instructions = harness.instructions.get(harness.wtA) ?? '';
    expect(instructions).toContain(`-f ${composeFile} --project-directory ${harness.wtA}`);
    expect(instructions).toContain('stored in Harness, not committed');
  });

  test('extra stored files are bind-mounted over <workspace>/.harness via a generated override', async () => {
    const config = {
      services: { app: { volumes: [{ type: 'bind', source: '', target: '/workspace' }, { type: 'volume', source: 'nm', target: '/workspace/node_modules' }] } },
    };
    const harness = setup({
      manifest: null,
      readManifest: (dataDir) => createManifestResolver(new StoredSetups(dataDir)),
      respond: (call) => {
        if (call.bin !== KIRI || !call.args.includes('config')) return undefined;
        config.services.app.volumes[0] = { type: 'bind', source: harness.wtA, target: '/workspace' };
        return { ...OK, stdout: JSON.stringify(config) };
      },
    });
    const filesRoot = (await storeSetup(harness.dataDir, harness.root, { '.harness/fake-credentials.json': '{}' })).filesRootOf(harness.root);
    expect((await harness.controller.ensure({ worktree: harness.wtA, projectRoot: harness.root })).status).toBe('running');
    const up = harness.compose('up')[0]?.args ?? [];
    const override = up[up.indexOf('--project-directory') - 1] ?? '';
    expect(override.endsWith('harness-mount.yaml')).toBe(true);
    const text = readFileSync(override, 'utf8');
    expect(text).toContain(`source: ${JSON.stringify(path.join(filesRoot, '.harness'))}`);
    expect(text).toContain('target: "/workspace/.harness"');
  });

  test('the mount override skips services without a project-directory bind', () => {
    const override = buildHarnessMountOverride({ services: { db: { volumes: [{ type: 'volume', source: 'data', target: '/var/lib' }] } } }, '/wt', '/stored/.harness');
    expect(override).toBeNull();
  });
});
