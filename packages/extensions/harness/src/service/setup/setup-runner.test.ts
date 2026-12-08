import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, realpathSync, symlinkSync } from 'node:fs';
import path from 'node:path';

import type { ServiceProjectSetupUpdate, ServiceSessionStart } from '@openchamber/sdk';

import type { SetupRecord } from '../../shared/setup-protocol.ts';
import { StoredSetups } from '../stored-setup/store.ts';
import { StoredSetupService } from '../stored-setup/stored-setup-service.ts';
import { setupTimedOutMessage } from './constants.ts';
import { SetupRunner, type Validator } from './setup-runner.ts';
import { SetupStore } from './setup-store.ts';
import type { SetupValidation, ValidationStep } from './setup-validator.ts';
import { cleanupRepos, createRepo, git, pkg, tempDir } from './setup.test-support.ts';
import { runCommand } from './shell.ts';
import type { TurnOutcome } from './turn-waiter.ts';

afterEach(cleanupRepos);

const VITE_REPO = {
  'package.json': pkg({ scripts: { dev: 'vite', lint: 'eslint .' }, devDependencies: { vite: '^6' } }),
  'vite.config.ts': 'export default {};\n',
  'bun.lock': '',
};

const step = (name: string, passed: boolean, output = `${name} output`): ValidationStep => ({ step: name, passed, summary: output, output, preExisting: [] });

const passing: SetupValidation = {
  passed: true,
  steps: [step('manifest', true), step('bootstrap', true), step('checks', true), step('preview', true, 'Preview answered at http://app.x.kiri.local.')],
  failing: null,
  blocker: null,
  previewUrl: 'http://app.x.kiri.local',
};

const failingAt = (name: string, output: string): SetupValidation => {
  const failed = step(name, false, output);
  return { passed: false, steps: [step('manifest', true), failed], failing: failed, blocker: null, previewUrl: null };
};

type HarnessOptions = { validations: SetupValidation[]; turns?: Array<TurnOutcome | Promise<TurnOutcome>>; now?: () => number; wallTimeMs?: number };

const makeRunner = (options: HarnessOptions) => {
  const dataDir = tempDir('setup-runner-data-');
  const started: ServiceSessionStart[] = [];
  const sent: Array<{ sessionId: string; prompt: string }> = [];
  const published: SetupRecord[] = [];
  const validations = [...options.validations];
  const turns = [...(options.turns ?? [])];
  const validator: Validator = { validate: async () => validations.shift() ?? passing };
  const stopped: Array<{ target: string; removeVolumes: boolean | undefined }> = [];
  const wallTimeFor: string[] = [];
  const personal: ServiceProjectSetupUpdate[] = [];
  const stored = new StoredSetupService({
    store: new StoredSetups(dataDir),
    run: runCommand,
    writePersonal: async (update) => {
      personal.push(update);
      return { saved: true };
    },
    now: () => 5_000,
  });
  const runner = new SetupRunner({
    sessions: {
      start: async (input) => {
        started.push(input);
        return { sessionId: 'ses_1', directory: input.directory ?? null };
      },
      send: async (sessionId, prompt) => {
        sent.push({ sessionId, prompt });
        return { sent: true };
      },
    },
    publish: (record) => published.push(record),
    store: new SetupStore(path.join(dataDir, 'setup-status.json')),
    run: runCommand,
    stored,
    createValidator: () => validator,
    preview: () => ({
      stop: async (target, options) => {
        stopped.push({ target, removeVolumes: options?.removeVolumes });
      },
    }),
    waitForTurn: async () => turns.shift() ?? 'finished',
    detectDomain: async () => 'kiri.local',
    now: options.now ?? (() => 1_000),
    randomKey: () => 'abc1234',
    dataDir,
    maxRepairs: 3,
    wallTimeMs: (worktree) => {
      wallTimeFor.push(worktree);
      return options.wallTimeMs ?? 60_000;
    },
  });
  return { runner, started, sent, published, dataDir, stopped, wallTimeFor, personal, stored };
};

const finalRecord = (published: SetupRecord[]): SetupRecord | undefined => published.at(-1);

describe('SetupRunner', () => {
  test('drafts on harness/setup, validates, stores the setup in Harness without committing, and removes the setup worktree', async () => {
    const repo = createRepo(VITE_REPO, true);
    const head = git(repo, 'rev-parse', 'HEAD');
    const harness = makeRunner({ validations: [passing] });
    const response = await harness.runner.start({ projectRoot: repo });
    expect(response.state).toBe('started');
    await harness.runner.waitForIdle();

    const record = finalRecord(harness.published);
    expect(record).toMatchObject({ status: 'ready', branch: null, worktree: null, sessionId: 'ses_1', previewUrl: 'http://app.x.kiri.local', detail: null });
    expect(record?.steps.map((entry) => entry.step)).toEqual(['draft', 'agent', 'manifest', 'bootstrap', 'checks', 'preview', 'store', 'config']);
    const worktree = harness.started[0]?.directory ?? '';
    expect(harness.started).toEqual([expect.objectContaining({ title: 'Harness setup' })]);
    expect(harness.started[0]?.prompt).toContain('kiri compose -p harness-setupabc1234 -f .harness/compose.yaml --project-directory . up -d --wait');
    expect(existsSync(worktree)).toBe(false);
    expect(git(repo, 'branch', '--list', '--format=%(refname:short)', 'harness/*')).toBe('');
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(head);
    expect(git(repo, 'status', '--porcelain')).toBe('');

    const stored = await harness.stored.read(repo);
    expect(stored).toMatchObject({ source: { kind: 'setup', branch: 'main', commit: head }, savedToRepo: null, files: ['.harness/compose.yaml', '.harness/harness.json'] });
    expect(stored?.config.projectActions?.map((action) => action.id)).toContain('lint');
    expect(harness.personal).toHaveLength(1);
    expect(harness.personal[0]).toMatchObject({ directory: realpathSync.native(repo), remove: { commands: [], actionIds: [] } });
    expect(harness.personal[0]?.add.projectActions.map((action) => action.id)).toContain('lint');
    expect(stored?.personal.actionIds).toEqual(harness.personal[0]?.add.projectActions.map((action) => action.id));
    expect(harness.sent).toHaveLength(1);
    expect(harness.sent[0]?.prompt).toContain('report = HarnessSetupReport(');
    expect(harness.sent[0]?.prompt).toContain('http://app.x.kiri.local');
    expect(harness.sent[0]?.prompt).toContain('stored it for this project');
  });

  test('with saveToRepo, also commits on the setup branch and keeps the worktree', async () => {
    const repo = createRepo(VITE_REPO, true);
    const harness = makeRunner({ validations: [passing] });
    await harness.runner.start({ projectRoot: repo, saveToRepo: true });
    await harness.runner.waitForIdle();
    const record = finalRecord(harness.published);
    expect(record).toMatchObject({ status: 'ready', branch: 'harness/setup', saveToRepo: true });
    expect(record?.steps.map((entry) => entry.step)).toEqual(['draft', 'agent', 'manifest', 'bootstrap', 'checks', 'preview', 'commit', 'store', 'config']);
    const worktree = record?.worktree ?? '';
    expect(git(worktree, 'log', '-1', '--format=%s')).toBe('harness: add harness setup');
    expect(git(worktree, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort()).toEqual(['.harness/compose.yaml', '.harness/harness.json', '.openchamber/project.json']);
    expect((await harness.stored.read(repo))?.savedToRepo).toMatchObject({ branch: 'harness/setup' });
    expect(harness.sent[0]?.prompt).toContain('committed on branch `harness/setup`');
  });

  test('sends the failing step output back as a repair prompt until validation passes', async () => {
    const repo = createRepo(VITE_REPO, true);
    const harness = makeRunner({ validations: [failingAt('checks', 'lint: 3 errors'), failingAt('preview', 'preview error: port 5173'), passing] });
    await harness.runner.start({ projectRoot: repo });
    await harness.runner.waitForIdle();
    expect(finalRecord(harness.published)).toMatchObject({ status: 'ready', repairAttempts: 2 });
    const repairs = harness.sent.slice(0, 2).map((entry) => entry.prompt);
    expect(repairs[0]).toContain('failed at the **checks** step (repair attempt 1 of 3)');
    expect(repairs[0]).toContain('lint: 3 errors');
    expect(repairs[1]).toContain('port 5173');
    expect(harness.sent[2]?.prompt).toContain('HarnessSetupReport');
  });

  test('ends as needs_attention after three repair attempts, keeps the worktree uncommitted and stores nothing', async () => {
    const repo = createRepo(VITE_REPO, true);
    const failure = failingAt('bootstrap', 'bun install failed');
    const harness = makeRunner({ validations: [failure, failure, failure, failure, failure] });
    await harness.runner.start({ projectRoot: repo });
    await harness.runner.waitForIdle();
    const record = finalRecord(harness.published);
    expect(record).toMatchObject({ status: 'needs_attention', repairAttempts: 3, detail: 'Validation still fails at the bootstrap step after 3 repair attempts.' });
    expect(harness.sent.filter((entry) => entry.prompt.startsWith('Harness validation failed at the'))).toHaveLength(3);
    expect(git(record?.worktree ?? '', 'log', '-1', '--format=%s')).toBe('init');
    expect(git(record?.worktree ?? '', 'status', '--porcelain')).toContain('.harness/');
    expect(await harness.stored.read(repo)).toBeNull();
    expect(harness.personal).toEqual([]);
  });

  test('a blocker ends setup without spending repair attempts', async () => {
    const repo = createRepo(VITE_REPO, true);
    const blocked: SetupValidation = { ...failingAt('preview', 'Kiri is not available'), blocker: 'Kiri is not available' };
    const harness = makeRunner({ validations: [blocked] });
    await harness.runner.start({ projectRoot: repo });
    await harness.runner.waitForIdle();
    expect(finalRecord(harness.published)).toMatchObject({ status: 'needs_attention', repairAttempts: 0, detail: 'Kiri is not available' });
    expect(harness.sent).toHaveLength(1);
  });

  test('a turn past the wall-time cap ends as needs_attention without a report', async () => {
    const repo = createRepo(VITE_REPO, true);
    const harness = makeRunner({ validations: [], turns: ['timeout'] });
    await harness.runner.start({ projectRoot: repo });
    await harness.runner.waitForIdle();
    expect(finalRecord(harness.published)).toMatchObject({ status: 'needs_attention', detail: setupTimedOutMessage(60_000), continuation: { reason: 'timeout', failing: null, sandboxKey: 'setupabc1234' } });
    expect(harness.sent).toHaveLength(0);
  });

  test('asks for database isolation first, then remembers it for a re-run on a fresh branch', async () => {
    const repo = createRepo({ ...VITE_REPO, '.env.example': 'DATABASE_URL=postgres://localhost/app\n' }, true);
    const harness = makeRunner({ validations: [passing, passing] });
    expect(await harness.runner.start({ projectRoot: repo })).toEqual({ state: 'needs_isolation', databaseKind: 'postgres' });
    expect((await harness.runner.start({ projectRoot: repo, databaseIsolation: 'project' })).state).toBe('started');
    await harness.runner.waitForIdle();
    expect(finalRecord(harness.published)).toMatchObject({ databaseIsolation: 'project', databaseKind: 'postgres', status: 'ready' });
    expect((await harness.stored.read(repo))?.files).toContain('.harness/compose.shared.yaml');

    expect((await harness.runner.start({ projectRoot: repo })).state).toBe('started');
    await harness.runner.waitForIdle();
    expect(finalRecord(harness.published)).toMatchObject({ databaseIsolation: 'project', status: 'ready' });
    expect((await harness.stored.read(repo))?.databaseIsolation).toBe('project');
    expect(harness.personal[1]?.remove).toEqual(harness.personal[0] ? { commands: [...harness.personal[0].add.setupWorktree, ...harness.personal[0].add.teardownWorktree], actionIds: harness.personal[0].add.projectActions.map((action) => action.id) } : {});
  });

  test('a second start while one runs answers busy with the running record', async () => {
    const repo = createRepo(VITE_REPO, true);
    let release: (outcome: TurnOutcome) => void = () => undefined;
    const held = new Promise<TurnOutcome>((resolve) => {
      release = resolve;
    });
    const harness = makeRunner({ validations: [passing], turns: [held] });
    await harness.runner.start({ projectRoot: repo });
    const second = await harness.runner.start({ projectRoot: repo });
    expect(second.state).toBe('busy');
    release('finished');
    await harness.runner.waitForIdle();
    expect(finalRecord(harness.published)?.status).toBe('ready');
  });

  test('tears down the setup worktree, agent sandbox and secondary stacks with their volumes when it finishes', async () => {
    const repo = createRepo(VITE_REPO, true);
    const harness = makeRunner({ validations: [failingAt('preview', 'boom')], turns: ['finished'] });
    await harness.runner.start({ projectRoot: repo });
    await harness.runner.waitForIdle();
    const worktree = harness.started[0]?.directory ?? '';
    expect(harness.stopped).toEqual([
      { target: worktree, removeVolumes: true },
      { target: 'setupabc1234', removeVolumes: true },
      { target: 'bsetupabc1234', removeVolumes: true },
    ]);
  });

  test('keys records by the canonical project root whichever spelling of the path is used', async () => {
    const repo = createRepo(VITE_REPO, true);
    const alias = path.join(tempDir('setup-alias-'), 'repo');
    symlinkSync(repo, alias);
    const harness = makeRunner({ validations: [passing] });
    await harness.runner.start({ projectRoot: alias });
    await harness.runner.waitForIdle();
    const canonical = realpathSync.native(repo);
    expect(finalRecord(harness.published)?.projectRoot).toBe(canonical);
    expect((await harness.runner.status(repo))?.projectRoot).toBe(canonical);
    expect((await harness.runner.status(alias))?.status).toBe('ready');
  });

  test('a directory that is not a git repository is an error', async () => {
    const harness = makeRunner({ validations: [] });
    const response = await harness.runner.start({ projectRoot: tempDir('not-a-repo-') });
    expect(response.state).toBe('error');
  });

  test('uses the wall-time cap for the drafted worktree', async () => {
    const repo = createRepo(VITE_REPO, true);
    const harness = makeRunner({ validations: [], turns: ['timeout'], wallTimeMs: 45 * 60_000 });
    await harness.runner.start({ projectRoot: repo });
    await harness.runner.waitForIdle();
    const record = finalRecord(harness.published);
    expect(harness.wallTimeFor).toEqual([record?.worktree ?? '']);
    expect(record?.detail).toBe('Setup ran past its 45 minute limit.');
  });
});

describe('SetupRunner.continue', () => {
  test('after repair exhaustion, resends the failing output to the same session and worktree and finishes', async () => {
    const repo = createRepo(VITE_REPO, true);
    const failure = failingAt('bootstrap', 'bun install failed: EBADENGINE');
    const harness = makeRunner({ validations: [failure, failure, failure, failure, passing] });
    await harness.runner.start({ projectRoot: repo });
    await harness.runner.waitForIdle();
    const stuck = finalRecord(harness.published);
    expect(stuck).toMatchObject({ status: 'needs_attention', continuation: { reason: 'repairs', failing: { step: 'bootstrap', output: 'bun install failed: EBADENGINE' } } });

    const sentBefore = harness.sent.length;
    const response = await harness.runner.continue({ projectRoot: repo });
    expect(response).toMatchObject({ state: 'started', record: { status: 'pending', repairAttempts: 0, continuation: null } });
    await harness.runner.waitForIdle();

    expect(harness.started).toHaveLength(1);
    const resumed = harness.sent.slice(sentBefore);
    expect(resumed[0]).toMatchObject({ sessionId: 'ses_1' });
    expect(resumed[0]?.prompt).toContain('Continue where you left off');
    expect(resumed[0]?.prompt).toContain('bun install failed: EBADENGINE');
    expect(resumed.at(-1)?.prompt).toContain('HarnessSetupReport');
    const record = finalRecord(harness.published);
    expect(record).toMatchObject({ status: 'ready', worktree: null, branch: null, sessionId: 'ses_1', continuation: null, detail: null });
    expect(record?.steps.map((entry) => entry.step)).toEqual(['draft', 'agent', 'manifest', 'bootstrap', 'checks', 'preview', 'store', 'config']);
    expect(existsSync(stuck?.worktree ?? '')).toBe(false);
    expect(harness.wallTimeFor).toEqual([stuck?.worktree ?? '', stuck?.worktree ?? '']);
  });

  test('after a timeout, asks the agent to carry on and validates when it replies', async () => {
    const repo = createRepo(VITE_REPO, true);
    const harness = makeRunner({ validations: [passing], turns: ['timeout', 'finished'] });
    await harness.runner.start({ projectRoot: repo });
    await harness.runner.waitForIdle();
    expect((await harness.runner.continue({ projectRoot: repo })).state).toBe('started');
    await harness.runner.waitForIdle();
    expect(harness.sent[0]?.prompt).toBe('Continue where you left off. Harness will validate when you reply; tear down what you started before replying, then reply with a short summary.');
    expect(finalRecord(harness.published)).toMatchObject({ status: 'ready', branch: null });
    expect(harness.stopped.map((entry) => entry.target)).toContain('setupabc1234');
  });

  test('a blocker or a finished setup leaves nothing to continue', async () => {
    const repo = createRepo(VITE_REPO, true);
    const blocked: SetupValidation = { ...failingAt('preview', 'Kiri is not available'), blocker: 'Kiri is not available' };
    const harness = makeRunner({ validations: [blocked, passing] });
    expect((await harness.runner.continue({ projectRoot: repo })).state).toBe('error');
    await harness.runner.start({ projectRoot: repo });
    await harness.runner.waitForIdle();
    expect(finalRecord(harness.published)?.continuation).toBeNull();
    expect(await harness.runner.continue({ projectRoot: repo })).toMatchObject({ state: 'error' });
  });

  test('re-run after a continuable failure starts fresh on a new branch', async () => {
    const repo = createRepo(VITE_REPO, true);
    const harness = makeRunner({ validations: [passing], turns: ['timeout'] });
    await harness.runner.start({ projectRoot: repo });
    await harness.runner.waitForIdle();
    expect(finalRecord(harness.published)?.continuation).not.toBeNull();
    await harness.runner.start({ projectRoot: repo });
    await harness.runner.waitForIdle();
    expect(finalRecord(harness.published)).toMatchObject({ status: 'ready', branch: null, continuation: null });
    expect(harness.started).toHaveLength(2);
    expect(harness.started[1]?.directory).toContain('harness-setup-2');
    expect(git(repo, 'branch', '--list', '--format=%(refname:short)', 'harness/*')).toBe('harness/setup');
  });
});
