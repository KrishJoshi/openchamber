import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { ServiceProjectSetupUpdate } from '@openchamber/sdk';

import type { ProjectConfig } from '../setup/project-config.ts';
import { cleanupRepos, createRepo, git, tempDir } from '../setup/setup.test-support.ts';
import { runCommand } from '../setup/shell.ts';
import { personalAdditionsOf, pointAtStoredFiles } from './personal-config.ts';
import { saveStoredSetupToRepo } from './save-to-repo.ts';
import { StoredSetups } from './store.ts';
import { StoredSetupService } from './stored-setup-service.ts';

afterEach(cleanupRepos);

const MANIFEST = JSON.stringify({ version: 1, preview: { compose: '.harness/compose.yaml', service: 'app', port: 5173 } });
const COMPOSE = 'services:\n  app:\n    image: node:22\n';

const CONFIG: ProjectConfig = {
  version: 1,
  setupWorktree: ['cp "$ROOT_PROJECT_PATH/.env" .env', 'bun install'],
  setupWorktreeWait: true,
  teardownWorktree: ['rm -f .dev.vars'],
  projectActions: [
    { id: 'lint', name: 'Lint', icon: 'lint', command: 'bun run lint' },
    { id: 'harness-preview', name: 'Preview', command: 'kiri compose -p $HARNESS_PROJECT_NAME -f .harness/compose.yaml --project-directory . up -d --wait' },
  ],
};

const makeService = () => {
  const dataDir = tempDir('stored-setup-data-');
  const updates: ServiceProjectSetupUpdate[] = [];
  const store = new StoredSetups(dataDir);
  const service = new StoredSetupService({
    store,
    run: runCommand,
    writePersonal: async (update) => {
      updates.push(update);
      return { saved: true };
    },
    now: () => 7_000,
  });
  return { dataDir, store, service, updates };
};

const commitSetupBranch = (repo: string, branch: string, message = 'harness: add harness setup'): string => {
  git(repo, 'checkout', '-q', '-b', branch);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', message);
  const commit = git(repo, 'rev-parse', 'HEAD');
  git(repo, 'checkout', '-q', 'main');
  return commit;
};

describe('personal config additions', () => {
  test('drop commands and actions the repository already shares, and point .harness paths at the stored files', () => {
    const shared: ProjectConfig = { version: 1, setupWorktree: ['bun install'], projectActions: [{ id: 'lint', name: 'Lint', command: 'bun run lint' }] };
    const additions = personalAdditionsOf(CONFIG, shared, '/data/files');
    expect(additions.setupWorktree).toEqual(['cp "$ROOT_PROJECT_PATH/.env" .env']);
    expect(additions.setupWorktreeWait).toBe(true);
    expect(additions.teardownWorktree).toEqual(['rm -f .dev.vars']);
    expect(additions.projectActions).toEqual([
      { id: 'harness-preview', name: 'Preview', command: 'kiri compose -p $HARNESS_PROJECT_NAME -f /data/files/.harness/compose.yaml --project-directory . up -d --wait' },
    ]);
  });

  test('rewrites only path-like .harness references', () => {
    expect(pointAtStoredFiles("cat '.harness/a.json' x.harness/b", '/s')).toBe("cat '/s/.harness/a.json' x.harness/b");
  });
});

describe('StoredSetupService', () => {
  test('persist stores files under the canonical project key and replaces its own previous personal entries', async () => {
    const repo = realpathSync.native(createRepo({ 'README.md': 'x' }, true));
    const { service, store, updates } = makeService();
    const files = { '.harness/harness.json': MANIFEST, '.harness/compose.yaml': COMPOSE };
    const source = { kind: 'setup' as const, branch: 'main', commit: 'abc' };
    await service.persist({ projectRoot: repo, files, config: CONFIG, databaseIsolation: null, source });
    const { stored, personalError } = await service.persist({ projectRoot: repo, files, config: { ...CONFIG, setupWorktree: ['bun install'] }, databaseIsolation: null, source });
    expect(personalError).toBeNull();
    expect(readFileSync(path.join(store.filesRootOf(repo), '.harness/compose.yaml'), 'utf8')).toBe(COMPOSE);
    expect(updates[0]?.remove).toEqual({ commands: [], actionIds: [] });
    expect(updates[1]?.remove).toEqual({ commands: ['cp "$ROOT_PROJECT_PATH/.env" .env', 'bun install', 'rm -f .dev.vars'], actionIds: ['lint', 'harness-preview'] });
    expect(stored.personal.commands).toEqual(['bun install', 'rm -f .dev.vars']);
    expect(await service.read(repo)).toMatchObject({ projectRoot: repo, files: ['.harness/compose.yaml', '.harness/harness.json'] });
  });

  test('a failing personal config write still keeps the stored setup and reports why', async () => {
    const repo = createRepo({ 'README.md': 'x' }, true);
    const dataDir = tempDir('stored-setup-data-');
    const service = new StoredSetupService({ store: new StoredSetups(dataDir), run: runCommand, writePersonal: async () => { throw new Error('PROJECT_NOT_FOUND'); }, now: () => 1 });
    const result = await service.persist({ projectRoot: repo, files: { '.harness/harness.json': MANIFEST }, config: CONFIG, databaseIsolation: null, source: { kind: 'setup', branch: null, commit: null } });
    expect(result.personalError).toContain('PROJECT_NOT_FOUND');
    expect(await service.read(repo)).not.toBeNull();
  });

  test('imports the newest harness/setup* branch whose tip is the Harness setup commit, and writes the personal config', async () => {
    const repo = realpathSync.native(createRepo({ 'README.md': 'x' }, true));
    const { service, updates } = makeService();
    git(repo, 'checkout', '-q', '-b', 'harness/setup');
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'unrelated work');
    git(repo, 'checkout', '-q', 'main');
    const files = { '.harness/harness.json': MANIFEST, '.harness/compose.yaml': COMPOSE, '.harness/fake-credentials.json': '{}', '.openchamber/project.json': JSON.stringify(CONFIG) };
    for (const [relPath, content] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(repo, relPath)), { recursive: true });
      writeFileSync(path.join(repo, relPath), content);
    }
    const commit = commitSetupBranch(repo, 'harness/setup-2');

    const result = await service.importFromBranch(repo, null);
    expect(result).toMatchObject({ state: 'imported', personalError: null });
    const stored = await service.read(repo);
    expect(stored).toMatchObject({
      source: { kind: 'import', branch: 'harness/setup-2', commit },
      savedToRepo: { branch: 'harness/setup-2', commit },
      files: ['.harness/compose.yaml', '.harness/fake-credentials.json', '.harness/harness.json'],
      config: { setupWorktree: CONFIG.setupWorktree },
    });
    expect(updates[0]?.add.setupWorktree).toEqual(CONFIG.setupWorktree);
    expect(existsSync(path.join(repo, '.harness'))).toBe(false);
    expect(await service.importFromBranch(repo, null)).toEqual({ state: 'exists' });
  });

  test('import finds nothing when no setup branch carries the Harness commit', async () => {
    const repo = createRepo({ 'README.md': 'x' }, true);
    const { service } = makeService();
    git(repo, 'branch', 'harness/setup');
    expect(await service.importFromBranch(repo, 'harness/setup')).toEqual({ state: 'none' });
  });

  test('once the repository commits the same commands, drops the duplicated personal entries so they do not run twice', async () => {
    const repo = realpathSync.native(createRepo({ 'README.md': 'x' }, true));
    const { service, updates } = makeService();
    await service.persist({ projectRoot: repo, files: { '.harness/harness.json': MANIFEST }, config: CONFIG, databaseIsolation: null, source: { kind: 'setup', branch: null, commit: null } });
    expect(await service.dropRepoDuplicates(repo)).toMatchObject({ personal: { actionIds: ['lint', 'harness-preview'] } });
    expect(updates).toHaveLength(1);

    const shared: ProjectConfig = { ...CONFIG, projectActions: CONFIG.projectActions?.filter((action) => action.id === 'harness-preview') };
    mkdirSync(path.join(repo, '.openchamber'), { recursive: true });
    writeFileSync(path.join(repo, '.openchamber/project.json'), JSON.stringify(shared));

    const reconciled = await service.dropRepoDuplicates(repo);
    expect(updates[1]).toEqual({
      directory: repo,
      add: { setupWorktree: [], teardownWorktree: [], projectActions: [] },
      remove: { commands: [...CONFIG.setupWorktree ?? [], ...CONFIG.teardownWorktree ?? []], actionIds: ['harness-preview'] },
    });
    expect(reconciled?.personal).toEqual({ commands: [], actionIds: ['lint'] });
    expect((await service.read(repo))?.personal).toEqual({ commands: [], actionIds: ['lint'] });
    await service.dropRepoDuplicates(repo);
    expect(updates).toHaveLength(2);
  });

  test('an unreadable repository config never drops personal entries', async () => {
    const repo = realpathSync.native(createRepo({ 'README.md': 'x' }, true));
    const { service, updates } = makeService();
    await service.persist({ projectRoot: repo, files: { '.harness/harness.json': MANIFEST }, config: CONFIG, databaseIsolation: null, source: { kind: 'setup', branch: null, commit: null } });
    mkdirSync(path.join(repo, '.openchamber'), { recursive: true });
    writeFileSync(path.join(repo, '.openchamber/project.json'), '{ not json');
    await service.dropRepoDuplicates(repo);
    expect(updates).toHaveLength(1);
  });

  test('forget removes exactly the personal entries Harness wrote and the stored files', async () => {
    const repo = createRepo({ 'README.md': 'x' }, true);
    const { service, updates } = makeService();
    await service.persist({ projectRoot: repo, files: { '.harness/harness.json': MANIFEST }, config: CONFIG, databaseIsolation: null, source: { kind: 'setup', branch: null, commit: null } });
    expect(await service.forget(repo)).toBe(true);
    expect(updates[1]).toMatchObject({ add: { setupWorktree: [], teardownWorktree: [], projectActions: [] }, remove: { actionIds: ['lint', 'harness-preview'] } });
    expect(await service.read(repo)).toBeNull();
    expect(await service.forget(repo)).toBe(false);
  });
});

describe('save to repo', () => {
  test('commits the stored files and project config on a fresh harness/setup branch without touching the checkout', async () => {
    const repo = realpathSync.native(createRepo({ 'README.md': 'x' }, true));
    const head = git(repo, 'rev-parse', 'HEAD');
    const { service, dataDir } = makeService();
    await service.persist({ projectRoot: repo, files: { '.harness/harness.json': MANIFEST, '.harness/compose.yaml': COMPOSE }, config: CONFIG, databaseIsolation: null, source: { kind: 'setup', branch: 'main', commit: head } });

    const result = await saveStoredSetupToRepo({ stored: service, run: runCommand, dataDir, now: () => 9 }, repo);
    expect(result).toMatchObject({ state: 'saved', savedToRepo: { branch: 'harness/setup', at: 9 } });
    expect(git(repo, 'log', '-1', '--format=%s', 'harness/setup')).toBe('harness: add harness setup');
    expect(git(repo, 'show', '--name-only', '--format=', 'harness/setup').split('\n').sort()).toEqual(['.harness/compose.yaml', '.harness/harness.json', '.openchamber/project.json']);
    expect(JSON.parse(git(repo, 'show', 'harness/setup:.openchamber/project.json'))).toMatchObject({ setupWorktree: CONFIG.setupWorktree });
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(head);
    expect(git(repo, 'worktree', 'list', '--porcelain').split('\n').filter((line) => line.startsWith('worktree '))).toHaveLength(1);
    expect((await service.read(repo))?.savedToRepo?.branch).toBe('harness/setup');

    const again = await saveStoredSetupToRepo({ stored: service, run: runCommand, dataDir, now: () => 10 }, repo);
    expect(again).toMatchObject({ state: 'saved', savedToRepo: { branch: 'harness/setup-2' } });
  });

  test('without a stored setup it is an error', async () => {
    const repo = createRepo({ 'README.md': 'x' }, true);
    const { service, dataDir } = makeService();
    expect(await saveStoredSetupToRepo({ stored: service, run: runCommand, dataDir, now: () => 1 }, repo)).toMatchObject({ state: 'error' });
  });
});
