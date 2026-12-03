import { describe, expect, test } from 'bun:test';

import type { HarnessManifest } from '../../shared/manifest.ts';
import { buildReportPrompt, buildSetupPrompt, type SetupPromptInput } from './setup-prompts.ts';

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
    expect(text).toContain('node:22-bookworm');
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
      branch: 'harness/setup',
      detail: null,
      steps: [{ step: 'checks', passed: true, summary: 'ran "lint"' }],
      previewUrl: 'http://app.x.kiri.local',
    });
    expect(text).toContain('report = HarnessSetupReport("[{\\"step\\":\\"checks\\",\\"passed\\":true,\\"summary\\":\\"ran \\\\\\"lint\\\\\\"\\"}]", "http://app.x.kiri.local")');
    expect(text).toContain('```openui-lang');
  });
});
