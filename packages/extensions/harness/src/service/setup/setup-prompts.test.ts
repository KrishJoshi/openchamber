import { describe, expect, test } from 'bun:test';

import type { HarnessManifest } from '../../shared/manifest.ts';
import { buildContinuePrompt, buildReportPrompt, buildSetupPrompt, type SetupPromptInput } from './setup-prompts.ts';

const manifest: HarnessManifest = {
  version: 1,
  preview: { compose: '.harness/compose.yaml', service: 'app', port: 5173, healthPath: '/', readyTimeoutMs: 120_000 },
  database: null,
};

const input = (overrides: Partial<SetupPromptInput> = {}): SetupPromptInput => ({
  projectName: 'inventory',
  branch: 'harness/setup',
  manifest,
  files: ['.harness/harness.json', '.openchamber/project.json'],
  notes: [],
  missingEnvHints: [],
  sandbox: { key: 'setupabc1234', projectKey: 'inventory', domain: 'kiri.local' },
  ...overrides,
});

describe('buildSetupPrompt', () => {
  test('gives the agent the exact kiri stack commands, URL and full-permission rules', () => {
    const text = buildSetupPrompt(input());
    expect(text).toContain('## Run the preview yourself');
    expect(text).toContain('kiri compose -p harness-setupabc1234 -f .harness/compose.yaml --project-directory . up -d --wait');
    expect(text).toContain('HARNESS_PREVIEW_HOST=app.harness-setupabc1234.kiri.local');
    expect(text).toContain('http://app.harness-setupabc1234.kiri.local/');
    expect(text).toContain('logs --no-color --tail 100 app');
    expect(text).toContain('You have full permissions');
    expect(text).toContain('Don\'t reply until you\'ve seen it work yourself');
    expect(text).toContain('node:<major>-bookworm');
  });

  test('omits the preview section without a sandbox or a preview', () => {
    expect(buildSetupPrompt(input({ sandbox: null }))).not.toContain('Run the preview yourself');
    expect(buildSetupPrompt(input({ manifest: { ...manifest, preview: null } }))).not.toContain('Run the preview yourself');
  });

  test('explains the shared database stack for per-project isolation', () => {
    const text = buildSetupPrompt(input({ manifest: { ...manifest, database: { kind: 'postgres', isolation: 'project', service: 'db', dataPath: null, migrate: null } } }));
    expect(text).toContain('kiri compose -p harness-inventory-shared -f .harness/compose.shared.yaml');
  });
});

describe('buildReportPrompt', () => {
  test('hands the agent a ready-made HarnessSetupReport block with escaped steps JSON', () => {
    const text = buildReportPrompt({
      passed: true,
      committedBranch: null,
      worktree: null,
      detail: null,
      steps: [{ step: 'checks', passed: true, summary: 'ran "lint"' }],
      previewUrl: 'http://app.x.kiri.local',
    });
    expect(text).toContain('report = HarnessSetupReport("[{\\"step\\":\\"checks\\",\\"passed\\":true,\\"summary\\":\\"ran \\\\\\"lint\\\\\\"\\"}]", "http://app.x.kiri.local")');
    expect(text).toContain('```openui-lang');
    expect(text).toContain('stored it for this project');
    expect(text).not.toContain('committed on branch');
  });

  test('names the branch only when the user chose to save to the repo, and the worktree on failure', () => {
    const base = { detail: 'boom', steps: [], previewUrl: null };
    expect(buildReportPrompt({ ...base, passed: true, committedBranch: 'harness/setup-2', worktree: null })).toContain('committed on branch `harness/setup-2`');
    expect(buildReportPrompt({ ...base, passed: false, committedBranch: null, worktree: '/data/wt' })).toContain('left in the setup worktree `/data/wt`');
  });
});

describe('buildContinuePrompt', () => {
  test('asks the agent to carry on when nothing failed validation yet', () => {
    const text = buildContinuePrompt(null);
    expect(text).toContain('Continue where you left off');
    expect(text).toContain('Harness will validate when you reply');
  });

  test('includes the failing step output when validation had failed', () => {
    const text = buildContinuePrompt({ step: 'preview', output: 'container exited: EBADENGINE node 22', preExisting: ['lint'] });
    expect(text).toContain('last failed at the **preview** step');
    expect(text).toContain('EBADENGINE node 22');
    expect(text).toContain('can be ignored: lint');
  });
});
