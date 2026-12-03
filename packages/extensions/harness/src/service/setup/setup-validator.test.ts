import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { HarnessManifest } from '../../shared/manifest.ts';
import type { EnsurePreviewInput, PreviewController, PreviewState } from '../preview/contract.ts';
import { SETUP_KIRI_UNAVAILABLE_MESSAGE, SETUP_PREVIEW_UNREGISTERED_MESSAGE } from './constants.ts';
import type { ProjectConfig } from './project-config.ts';
import { SetupValidator } from './setup-validator.ts';
import { cleanupRepos, tempDir } from './setup.test-support.ts';
import type { CommandRequest, CommandResult } from './shell.ts';

afterEach(cleanupRepos);

const PROJECT_ROOT = '/repo';

const manifestWith = (overrides: Partial<HarnessManifest> = {}): HarnessManifest => ({
  version: 1,
  preview: { compose: '.harness/compose.yaml', service: 'app', port: 5173, healthPath: '/', readyTimeoutMs: 1_000 },
  database: null,
  ...overrides,
});

const CONFIG: ProjectConfig = {
  version: 1,
  setupWorktree: ['cp env', 'bun install'],
  projectActions: [
    { id: 'lint', name: 'Lint', command: 'bun run lint' },
    { id: 'test', name: 'Test', command: 'bun test' },
    { id: 'harness-preview', name: 'Preview', command: 'kiri compose up' },
  ],
};

const writeWorktree = (manifestText: string | null, configText: string): string => {
  const dir = tempDir('setup-validator-');
  mkdirSync(path.join(dir, '.harness'), { recursive: true });
  mkdirSync(path.join(dir, '.openchamber'), { recursive: true });
  if (manifestText !== null) writeFileSync(path.join(dir, '.harness/harness.json'), manifestText);
  writeFileSync(path.join(dir, '.openchamber/project.json'), configText);
  return dir;
};

const makeWorktree = (manifest: HarnessManifest | null, config: ProjectConfig = CONFIG): string => (
  writeWorktree(manifest === null ? null : JSON.stringify(manifest), JSON.stringify(config))
);

type Rule = { command: string; cwd?: string; result: CommandResult };

const ok = (output = 'ok'): CommandResult => ({ exitCode: 0, output, timedOut: false });
const fail = (output: string): CommandResult => ({ exitCode: 1, output, timedOut: false });

const fakeRunner = (rules: Rule[]) => {
  const calls: CommandRequest[] = [];
  const run = async (request: CommandRequest): Promise<CommandResult> => {
    calls.push(request);
    const rule = rules.find((entry) => entry.command === request.command && (entry.cwd === undefined || entry.cwd === request.cwd));
    return rule?.result ?? ok();
  };
  return { run, calls };
};

const runningState = (input: EnsurePreviewInput): PreviewState => ({
  worktree: input.worktree,
  projectRoot: input.projectRoot,
  key: input.key ?? 'wt',
  status: 'running',
  url: `http://app.harness-${input.key ?? 'wt'}.kiri.local`,
  error: null,
  updatedAt: 0,
});

const fakePreview = (options: { available?: boolean; ensure?: (input: EnsurePreviewInput) => PreviewState } = {}) => {
  const ensured: EnsurePreviewInput[] = [];
  const stopped: Array<{ worktree: string; removeVolumes: boolean }> = [];
  const controller: PreviewController = {
    ensure: async (input) => {
      ensured.push(input);
      return (options.ensure ?? runningState)(input);
    },
    stop: async (worktree, stopOptions) => {
      stopped.push({ worktree, removeVolumes: stopOptions?.removeVolumes ?? false });
    },
    get: () => null,
    list: () => [],
    logs: async () => 'vite: port in use',
    isAvailable: async () => options.available ?? true,
  };
  return { controller, ensured, stopped };
};

const validatorWith = (run: (request: CommandRequest) => Promise<CommandResult>, controller: PreviewController | null) => (
  new SetupValidator({ run, preview: () => controller, commandTimeoutMs: 1_000, logTail: 50 })
);

describe('SetupValidator', () => {
  test('a missing harness.json fails the manifest step', async () => {
    const result = await validatorWith(fakeRunner([]).run, fakePreview().controller).validate({ projectRoot: PROJECT_ROOT, worktree: makeWorktree(null), secondaryKey: 'b1' });
    expect(result.passed).toBe(false);
    expect(result.failing).toMatchObject({ step: 'manifest', passed: false });
    expect(result.failing?.output).toContain('.harness/harness.json is missing');
  });

  test('an invalid project.json fails the manifest step', async () => {
    const result = await validatorWith(fakeRunner([]).run, fakePreview().controller).validate({ projectRoot: PROJECT_ROOT, worktree: writeWorktree(JSON.stringify(manifestWith()), '{"version":2}'), secondaryKey: 'b1' });
    expect(result.failing?.step).toBe('manifest');
    expect(result.failing?.output).toContain('.openchamber/project.json is invalid');
  });

  test('runs setupWorktree in the worktree with ROOT_PROJECT_PATH and stops at the first failure', async () => {
    const worktree = makeWorktree(manifestWith());
    const runner = fakeRunner([{ command: 'bun install', result: fail('lockfile mismatch') }]);
    const result = await validatorWith(runner.run, fakePreview().controller).validate({ projectRoot: PROJECT_ROOT, worktree, secondaryKey: 'b1' });
    expect(result.failing).toMatchObject({ step: 'bootstrap', summary: 'setupWorktree command exited 1: bun install' });
    expect(result.failing?.output).toContain('lockfile mismatch');
    expect(runner.calls.map((call) => [call.command, call.cwd, call.env?.ROOT_PROJECT_PATH])).toEqual([
      ['cp env', worktree, PROJECT_ROOT],
      ['bun install', worktree, PROJECT_ROOT],
    ]);
  });

  test('a check that also fails on the project root is pre-existing; a new failure fails the step', async () => {
    const worktree = makeWorktree(manifestWith());
    const runner = fakeRunner([
      { command: 'bun test', result: fail('old failure') },
      { command: 'bun run lint', cwd: worktree, result: fail('new lint error') },
    ]);
    const result = await validatorWith(runner.run, fakePreview().controller).validate({ projectRoot: PROJECT_ROOT, worktree, secondaryKey: 'b1' });
    expect(result.failing).toMatchObject({ step: 'checks', preExisting: ['bun test'] });
    expect(result.failing?.output).toContain('new lint error');
    expect(result.failing?.output).not.toContain('old failure');
  });

  test('pre-existing check failures alone do not block, and the preview is verified then torn down', async () => {
    const worktree = makeWorktree(manifestWith());
    const runner = fakeRunner([{ command: 'bun test', result: fail('old failure') }]);
    const preview = fakePreview();
    const result = await validatorWith(runner.run, preview.controller).validate({ projectRoot: PROJECT_ROOT, worktree, secondaryKey: 'b1' });
    expect(result.passed).toBe(true);
    expect(result.steps.map((entry) => [entry.step, entry.passed])).toEqual([['manifest', true], ['bootstrap', true], ['checks', true], ['preview', true]]);
    expect(result.steps[2]?.summary).toBe('1 of 2 check(s) passed; 1 already failing on the project root (ignored).');
    expect(result.previewUrl).toBe('http://app.harness-wt.kiri.local');
    expect(preview.ensured).toEqual([{ projectRoot: PROJECT_ROOT, worktree }]);
    expect(preview.stopped).toEqual([{ worktree, removeVolumes: true }]);
  });

  test('a preview that does not reach running fails with its error and log tail', async () => {
    const worktree = makeWorktree(manifestWith());
    const preview = fakePreview({ ensure: (input) => ({ ...runningState(input), status: 'error', url: null, error: 'healthcheck timed out' }) });
    const result = await validatorWith(fakeRunner([]).run, preview.controller).validate({ projectRoot: PROJECT_ROOT, worktree, secondaryKey: 'b1' });
    expect(result.blocker).toBeNull();
    expect(result.failing?.step).toBe('preview');
    expect(result.failing?.output).toContain('healthcheck timed out');
    expect(result.failing?.output).toContain('vite: port in use');
    expect(preview.stopped).toHaveLength(1);
  });

  test('per-project database starts a second stack with its own key', async () => {
    const worktree = makeWorktree(manifestWith({ database: { kind: 'postgres', isolation: 'project', service: 'db', dataPath: null, migrate: null } }));
    const preview = fakePreview();
    const result = await validatorWith(fakeRunner([]).run, preview.controller).validate({ projectRoot: PROJECT_ROOT, worktree, secondaryKey: 'bsetup1' });
    expect(result.passed).toBe(true);
    expect(preview.ensured).toEqual([{ projectRoot: PROJECT_ROOT, worktree }, { projectRoot: PROJECT_ROOT, worktree, key: 'bsetup1' }]);
    expect(preview.stopped).toHaveLength(2);
  });

  test('kiri unavailable or no preview controller is a blocker, not a repairable failure', async () => {
    const worktree = makeWorktree(manifestWith());
    const offline = await validatorWith(fakeRunner([]).run, fakePreview({ available: false }).controller).validate({ projectRoot: PROJECT_ROOT, worktree, secondaryKey: 'b1' });
    expect(offline.blocker).toBe(SETUP_KIRI_UNAVAILABLE_MESSAGE);
    const missing = await validatorWith(fakeRunner([]).run, null).validate({ projectRoot: PROJECT_ROOT, worktree, secondaryKey: 'b1' });
    expect(missing.blocker).toBe(SETUP_PREVIEW_UNREGISTERED_MESSAGE);
  });

  test('no preview in the manifest skips the preview step', async () => {
    const preview = fakePreview();
    const result = await validatorWith(fakeRunner([]).run, preview.controller).validate({ projectRoot: PROJECT_ROOT, worktree: makeWorktree(manifestWith({ preview: null })), secondaryKey: 'b1' });
    expect(result.passed).toBe(true);
    expect(result.steps.at(-1)).toMatchObject({ step: 'preview', skipped: true });
    expect(preview.ensured).toHaveLength(0);
  });
});
