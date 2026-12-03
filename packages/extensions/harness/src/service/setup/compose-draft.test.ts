import { describe, expect, test } from 'bun:test';

import { type ComposeDraftInput, draftComposeFiles } from './compose-draft.ts';
import type { DetectedDatabase } from './database-detect.ts';
import type { PreviewTarget } from './preview-inference.ts';
import { parseCompose } from './setup.test-support.ts';

const VITE_TARGET: PreviewTarget = {
  framework: 'vite',
  runtime: 'bun',
  appDir: '.',
  installDir: '.',
  installCommand: 'bun install',
  devCommand: 'bun run dev -- --host 0.0.0.0 --port 5173 --strictPort',
  port: 5173,
  packageManager: 'bun',
  notes: [],
};

const POSTGRES: DetectedDatabase = {
  kind: 'postgres',
  service: 'db',
  dataPath: null,
  migrate: 'npm run db:migrate',
  image: 'postgres:16-alpine',
  envHints: [],
  notes: [],
};

const input = (overrides: Partial<ComposeDraftInput> = {}): ComposeDraftInput => ({
  target: VITE_TARGET,
  service: 'app',
  healthPath: '/',
  envFiles: [],
  environment: {},
  database: null,
  isolation: 'task',
  nodeMajor: 22,
  ...overrides,
});

describe('draftComposeFiles', () => {
  test('bun app runs on the node image with a bun bootstrap and follows the preview contract', () => {
    const files = draftComposeFiles(input({ envFiles: ['.env', '.dev.vars'], environment: { APP_URL: 'http://app.${HARNESS_PROJECT_NAME}.${HARNESS_KIRI_DOMAIN}' } }));
    expect(Object.keys(files)).toEqual(['.harness/compose.yaml']);
    const doc = parseCompose(files['.harness/compose.yaml']);
    const app = doc.services.app;
    expect(app).toMatchObject({
      image: 'node:22-bookworm',
      working_dir: '/workspace',
      command: ['sh', '-lc', 'command -v bun >/dev/null || npm install -g --silent bun@1 && bun install && bun run dev -- --host 0.0.0.0 --port 5173 --strictPort'],
      volumes: ['.:/workspace', 'node_modules:/workspace/node_modules'],
      env_file: [
        { path: '.env', required: false },
        { path: '.dev.vars', required: false },
      ],
      environment: {
        __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS: '${HARNESS_PREVIEW_HOST}',
        APP_URL: 'http://app.${HARNESS_PROJECT_NAME}.${HARNESS_KIRI_DOMAIN}',
      },
      expose: ['5173'],
    });
    expect(app?.ports).toBeUndefined();
    expect(app?.healthcheck).toMatchObject({ test: ['CMD', 'node', '-e', expect.stringContaining('http://127.0.0.1:5173/')] });
    expect(doc.volumes).toEqual({ node_modules: {} });
  });

  test('escapes $ in user-derived shell so compose does not interpolate it', () => {
    const files = draftComposeFiles(input({ target: { ...VITE_TARGET, devCommand: 'PORT=$PORT bun run dev' } }));
    expect(files['.harness/compose.yaml']).toContain('PORT=$$PORT bun run dev');
  });

  test('per-task container DB lives in compose.yaml with depends_on', () => {
    const doc = parseCompose(draftComposeFiles(input({ database: POSTGRES, isolation: 'task' }))['.harness/compose.yaml']);
    expect(doc.services.app?.depends_on).toEqual({ db: { condition: 'service_healthy' } });
    expect(doc.services.app?.environment).toMatchObject({ DATABASE_URL: 'postgres://postgres:postgres@db:5432/app' });
    expect(doc.services.db).toMatchObject({ image: 'postgres:16-alpine', volumes: ['db-data:/var/lib/postgresql/data'] });
    expect(doc.services.db?.healthcheck).toMatchObject({ test: ['CMD-SHELL', 'pg_isready -U postgres -d app'] });
    expect(Object.keys(doc.volumes ?? {})).toEqual(['node_modules', 'db-data']);
  });

  test('per-project container DB goes to compose.shared.yaml on the harness network', () => {
    const files = draftComposeFiles(input({ database: POSTGRES, isolation: 'project' }));
    const preview = parseCompose(files['.harness/compose.yaml']);
    const shared = parseCompose(files['.harness/compose.shared.yaml']);
    expect(Object.keys(preview.services)).toEqual(['app']);
    expect(preview.services.app?.depends_on).toBeUndefined();
    expect(preview.services.app?.environment).toMatchObject({ DATABASE_URL: 'postgres://postgres:postgres@db:5432/app' });
    expect(Object.keys(shared.services)).toEqual(['db']);
    expect(shared.networks?.default?.name).toBe('harness-${HARNESS_PROJECT_KEY}-net');
    expect(shared.volumes).toEqual({ 'db-data': {} });
  });

  test('file DBs add no service', () => {
    const d1: DetectedDatabase = { ...POSTGRES, kind: 'd1', service: null, dataPath: '.wrangler/state', image: null };
    const doc = parseCompose(draftComposeFiles(input({ database: d1, isolation: 'project' }))['.harness/compose.yaml']);
    expect(Object.keys(doc.services)).toEqual(['app']);
  });

  test('subdir app in a workspace installs at the root and runs in its dir with corepack', () => {
    const target: PreviewTarget = {
      ...VITE_TARGET,
      framework: 'next',
      runtime: 'node',
      appDir: 'apps/web',
      installDir: '.',
      installCommand: 'pnpm install',
      devCommand: 'pnpm exec next dev -H 0.0.0.0 -p 3000',
      port: 3000,
      packageManager: 'pnpm',
    };
    const app = parseCompose(draftComposeFiles(input({ target }))['.harness/compose.yaml']).services.app;
    expect(app).toMatchObject({
      image: 'node:22-bookworm',
      working_dir: '/workspace/apps/web',
      command: ['sh', '-lc', 'corepack enable && (cd /workspace && pnpm install) && pnpm exec next dev -H 0.0.0.0 -p 3000'],
      volumes: ['.:/workspace', 'node_modules:/workspace/node_modules', 'node_modules_apps_web:/workspace/apps/web/node_modules'],
      environment: { COREPACK_ENABLE_DOWNLOAD_PROMPT: '0' },
    });
  });

  test('python uv app bootstraps uv, keeps .venv on a volume and probes with python', () => {
    const target: PreviewTarget = {
      framework: 'python',
      runtime: 'python',
      appDir: '.',
      installDir: '.',
      installCommand: 'uv sync',
      devCommand: 'uv run uvicorn main:app --host 0.0.0.0 --port 8000',
      port: 8000,
      packageManager: null,
      notes: [],
    };
    const app = parseCompose(draftComposeFiles(input({ target }))['.harness/compose.yaml']).services.app;
    expect(app?.command).toEqual(['sh', '-lc', 'pip install -q uv && uv sync && uv run uvicorn main:app --host 0.0.0.0 --port 8000']);
    expect(app?.volumes).toEqual(['.:/workspace', 'venv:/workspace/.venv']);
    expect(app?.healthcheck).toMatchObject({ test: ['CMD', 'python', '-c', expect.any(String)] });
  });

  test('node and bun apps use the node image for the detected major; python keeps its image', () => {
    const bun = parseCompose(draftComposeFiles(input({ nodeMajor: 24 }))['.harness/compose.yaml']).services.app;
    expect(bun?.image).toBe('node:24-bookworm');
    const python: PreviewTarget = { ...VITE_TARGET, framework: 'python', runtime: 'python', packageManager: null, installCommand: null, devCommand: 'uvicorn main:app' };
    expect(parseCompose(draftComposeFiles(input({ target: python, nodeMajor: 24 }))['.harness/compose.yaml']).services.app?.image).toBe('python:3.12-slim');
  });
});
