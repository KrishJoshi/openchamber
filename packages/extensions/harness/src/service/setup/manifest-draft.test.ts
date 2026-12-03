import { afterEach, describe, expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { parse as parseYaml } from 'yaml';

import { harnessManifestSchema } from '../../shared/manifest.ts';
import { draftSetup, type SetupDraft, type SetupDraftInput } from './manifest-draft.ts';
import { parseProjectConfig, type ProjectConfig } from './project-config.ts';
import { cleanupRepos, createRepo, parseCompose, pkg } from './setup.test-support.ts';

afterEach(cleanupRepos);

const COMPOSE = '.harness/compose.yaml';
const SHARED = '.harness/compose.shared.yaml';
const MANIFEST = '.harness/harness.json';
const PROJECT = '.openchamber/project.json';

const draft = (repoPath: string, overrides: Partial<SetupDraftInput> = {}): SetupDraft => {
  const result = draftSetup({ repoPath, projectRoot: repoPath, databaseIsolation: null, projectKey: 'demo', domain: 'kiri.local', ...overrides });
  expect(harnessManifestSchema.parse(JSON.parse(result.files[MANIFEST] ?? ''))).toEqual(result.manifest);
  for (const [file, content] of Object.entries(result.files)) {
    if (file.endsWith('.yaml')) expect(() => parseYaml(content)).not.toThrow();
  }
  return result;
};

const projectConfig = (result: SetupDraft): ProjectConfig => {
  const parsed = parseProjectConfig(result.files[PROJECT] ?? '');
  if (!parsed.config) throw new Error(parsed.error);
  return parsed.config;
};

const appCommand = (result: SetupDraft): string => {
  const command = parseCompose(result.files[COMPOSE]).services.app?.command;
  if (!Array.isArray(command)) throw new Error('app command missing');
  return String(command[2]);
};

const INVENTORY_LIKE = {
  'package.json': pkg({
    scripts: { dev: 'vite dev', typecheck: 'tsc -b', lint: 'oxlint', test: 'vitest run', 'db:migrate:local': 'wrangler d1 migrations apply atlas-dev --local' },
    devDependencies: { vite: '^8', wrangler: '^4', '@cloudflare/vite-plugin': '^1' },
  }),
  'bun.lock': '',
  'vite.config.ts': 'export default {}',
  'wrangler.jsonc': '{ "d1_databases": [{ "binding": "DB", "database_name": "atlas-dev" }] }',
  'drizzle.config.ts': 'export default { dialect: "sqlite" }',
  '.gitignore': '.dev.vars\n',
  '.dev.vars.example': 'APP_ORIGIN=http://localhost:8788\n',
};

const NEXT_PRISMA_POSTGRES = {
  'package.json': pkg({ scripts: { dev: 'next dev', 'db:migrate': 'prisma migrate deploy' }, dependencies: { next: '15' } }),
  'package-lock.json': '{}',
  'prisma/schema.prisma': 'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n',
  '.env.example': 'DATABASE_URL=\nNEXTAUTH_URL=http://localhost:3000\n',
};

describe('draftSetup: inventory-like vite + bun + wrangler d1', () => {
  test('harness.json holds only preview and database', () => {
    const result = draft(createRepo(INVENTORY_LIKE, true));
    expect(result.manifest).toEqual({
      version: 1,
      preview: { compose: COMPOSE, service: 'app', port: 5173, healthPath: '/', readyTimeoutMs: 120_000 },
      database: { kind: 'd1', isolation: 'task', service: null, dataPath: '.wrangler/state', migrate: 'bun run db:migrate:local' },
    });
    expect(Object.keys(result.files)).toEqual([MANIFEST, COMPOSE, PROJECT]);
    expect(parseCompose(result.files[COMPOSE]).services.app?.image).toBe('node:22-bookworm');
    expect(appCommand(result)).toBe('command -v bun >/dev/null || npm install -g --silent bun@1 && bun install && bun run dev -- --host 0.0.0.0 --port 5173 --strictPort');
    expect(result.notes.some((note) => note.includes('APP_ORIGIN'))).toBe(true);
  });

  test('project.json maps env copy, stub, install and setup into setupWorktree and the checks into actions', () => {
    const config = projectConfig(draft(createRepo(INVENTORY_LIKE, true)));
    expect(config.version).toBe(1);
    expect(config.setupWorktreeWait).toBe(true);
    const [copy, stub, install, setup] = config.setupWorktree ?? [];
    expect(copy).toContain('\'.env\' \'.env.local\' \'.dev.vars\'');
    expect(copy).toContain('$ROOT_PROJECT_PATH/$f');
    expect(stub).toContain('\'.dev.vars\'');
    expect(install).toBe('bun install');
    expect(setup).toBe('bun run db:migrate:local');
    expect((config.projectActions ?? []).map((action) => [action.id, action.command])).toEqual([
      ['typecheck', 'bun run typecheck'],
      ['lint', 'bun run lint'],
      ['test', 'bun run test'],
    ]);
    expect(config.teardownWorktree).toBeUndefined();
  });

  test('per-project isolation keeps d1 file state and emits no shared compose', () => {
    const result = draft(createRepo(INVENTORY_LIKE), { databaseIsolation: 'project' });
    expect(result.manifest.database?.isolation).toBe('project');
    expect(Object.keys(result.files)).toEqual([MANIFEST, COMPOSE, PROJECT]);
  });
});

describe('draftSetup: next + prisma + postgres', () => {
  test('per-task puts db in compose.yaml', () => {
    const result = draft(createRepo(NEXT_PRISMA_POSTGRES), { databaseIsolation: 'task' });
    expect(result.manifest.preview?.port).toBe(3000);
    expect(result.manifest.database).toEqual({ kind: 'postgres', isolation: 'task', service: 'db', dataPath: null, migrate: 'npm run db:migrate' });
    const doc = parseCompose(result.files[COMPOSE]);
    expect(Object.keys(doc.services)).toEqual(['app', 'db']);
    expect(doc.services.app?.environment).toMatchObject({
      DATABASE_URL: 'postgres://postgres:postgres@db:5432/app',
      NEXTAUTH_URL: 'http://app.${HARNESS_PROJECT_NAME}.${HARNESS_KIRI_DOMAIN}',
    });
    expect(appCommand(result)).toBe('npm install && npx next dev -H 0.0.0.0 -p 3000');
  });

  test('per-project puts db in compose.shared.yaml on the shared network', () => {
    const result = draft(createRepo(NEXT_PRISMA_POSTGRES), { databaseIsolation: 'project' });
    expect(Object.keys(result.files)).toEqual([MANIFEST, COMPOSE, SHARED, PROJECT]);
    expect(Object.keys(parseCompose(result.files[COMPOSE]).services)).toEqual(['app']);
    expect(parseCompose(result.files[SHARED]).networks?.default?.name).toBe('harness-${HARNESS_PROJECT_KEY}-net');
    expect(projectConfig(result).projectActions?.some((action) => action.id === 'harness-preview')).toBe(false);
  });
});

describe('draftSetup: preview inference', () => {
  test('vite with a custom dev script invokes vite directly', () => {
    const result = draft(createRepo({
      'package.json': pkg({ scripts: { dev: 'concurrently \'vite dev\' \'tsc -w\'' }, devDependencies: { vite: '^8' } }),
      'bun.lock': '',
    }));
    expect(appCommand(result)).toBe('command -v bun >/dev/null || npm install -g --silent bun@1 && bun install && bunx vite dev --host 0.0.0.0 --port 5173 --strictPort');
    expect(result.notes.some((note) => note.includes('not plain vite'))).toBe(true);
  });

  test('vite pulled in only by vitest is not treated as a vite app', () => {
    const result = draft(createRepo({
      'package.json': pkg({ scripts: { dev: 'nodemon', test: 'vitest run' }, dependencies: { express: '^5' }, devDependencies: { vite: '^8', vitest: '^4' } }),
      'yarn.lock': '',
    }));
    expect(result.manifest.preview?.port).toBe(3000);
    expect(appCommand(result)).toBe('corepack enable && yarn install && yarn dev');
    expect(parseCompose(result.files[COMPOSE]).services.app?.environment).toMatchObject({ PORT: '3000', HOST: '0.0.0.0' });
  });

  test('wrangler-only binds wrangler dev to 0.0.0.0:8787', () => {
    const result = draft(createRepo({
      'package.json': pkg({ scripts: { dev: 'wrangler dev' }, devDependencies: { wrangler: '^4' } }),
      'pnpm-lock.yaml': '',
      'wrangler.toml': '',
    }));
    expect(result.manifest.preview?.port).toBe(8787);
    expect(appCommand(result)).toBe('corepack enable && pnpm install && pnpm exec wrangler dev --ip 0.0.0.0 --port 8787');
  });

  test('fastapi app uses uvicorn on the python image', () => {
    const result = draft(createRepo({
      'pyproject.toml': '[project]\ndependencies = ["fastapi", "uvicorn"]\n[tool.uv]\n',
      'app/main.py': 'from fastapi import FastAPI\napp = FastAPI()\n',
    }));
    expect(result.manifest.preview?.port).toBe(8000);
    expect(parseCompose(result.files[COMPOSE]).services.app?.image).toBe('python:3.12-slim');
    expect(appCommand(result)).toBe('pip install -q uv && uv sync && uv run uvicorn app.main:app --host 0.0.0.0 --port 8000');
  });

  test('no web markers: preview null, no compose and no preview action', () => {
    const result = draft(createRepo({ 'package.json': pkg({ scripts: { build: 'tsc' }, devDependencies: { typescript: '^5' } }), 'bun.lock': '' }));
    expect(result.manifest.preview).toBeNull();
    expect(Object.keys(result.files)).toEqual([MANIFEST, PROJECT]);
    expect(result.notes).toContain('No web framework detected; preview disabled.');
    expect(projectConfig(result).projectActions?.some((action) => action.id === 'harness-preview')).toBe(false);
  });

  test('empty repo still yields a valid manifest', () => {
    const result = draft(createRepo({}));
    expect(result.manifest.preview).toBeNull();
    expect(result.manifest.database).toBeNull();
  });
});

describe('draftSetup: multi-service repos', () => {
  test('existing compose + several services: picks the web app and explains what to adapt', () => {
    const result = draft(createRepo({
      'package.json': pkg({ scripts: { dev: 'concurrently \'yarn dev:api\' \'yarn dev:web\'' } }),
      'yarn.lock': '',
      'compose.yaml': 'services:\n  web:\n    build: ./src/web/\n  api:\n    build: ./src/api/\n',
      'firebase.json': JSON.stringify({ emulators: { firestore: { port: 8080 } } }),
      'src/web/package.json': pkg({ scripts: { dev: 'next dev' }, dependencies: { next: '16' } }),
      'src/web/yarn.lock': '',
      'src/web/.env.example': 'NEXTAUTH_URL=\nREACT_APP_API_URL=\n',
      'src/api/package.json': pkg({ scripts: { dev: 'nodemon' }, dependencies: { express: '^5' }, devDependencies: { vite: '^8' } }),
      'src/api/yarn.lock': '',
    }));
    expect(result.manifest.preview?.port).toBe(3000);
    expect(result.manifest.database).toMatchObject({ kind: 'firestore', service: null });
    const app = parseCompose(result.files[COMPOSE]).services.app;
    expect(app?.working_dir).toBe('/workspace/src/web');
    expect(app?.env_file).toEqual([
      { path: '.env', required: false },
      { path: '.env.local', required: false },
      { path: '.dev.vars', required: false },
      { path: 'src/web/.env', required: false },
    ]);
    const notes = result.notes.join('\n');
    expect(notes).toContain('Existing compose.yaml defines services: web, api');
    expect(notes).toContain('src/api (node)');
    expect(notes).toContain('REACT_APP_API_URL');
    expect(notes).toContain('Firestore emulator');
  });
});

describe('draftSetup: env and existing config', () => {
  test('stubs gitignored example targets that are missing from the project root', () => {
    const repo = createRepo({ '.gitignore': '.dev.vars\n.env\n', '.dev.vars.example': 'SECRET=\n', '.env.example': 'A=1\n', 'config.example': 'x' }, true);
    writeFileSync(path.join(repo, '.env'), 'A=2\n');
    const result = draft(repo);
    expect(result.stubFromExample).toEqual(['.dev.vars.example']);
    expect(result.missingEnvHints).toEqual(['SECRET']);
  });

  test('does not stub examples whose target is not gitignored', () => {
    expect(draft(createRepo({ '.dev.vars.example': 'SECRET=\n' }, true)).stubFromExample).toEqual([]);
  });

  test('keeps foreign keys and actions from an existing project.json', () => {
    const repo = createRepo({
      'package.json': pkg({ scripts: { lint: 'eslint .' } }),
      'package-lock.json': '{}',
      '.openchamber/project.json': JSON.stringify({ version: 1, plansDir: 'docs/plans', setupWorktree: ['make tools'], projectActions: [{ id: 'lint', name: 'Old lint', command: 'old' }, { id: 'deploy', name: 'Deploy', command: 'make deploy' }] }),
    });
    const config = projectConfig(draft(repo));
    expect(config.plansDir).toBe('docs/plans');
    expect(config.setupWorktree?.at(-1)).toBe('make tools');
    expect(config.projectActions?.map((action) => [action.id, action.command])).toEqual([['lint', 'npm run lint'], ['deploy', 'make deploy']]);
  });

  test('drafts the node image for the Node major the app pins', () => {
    const result = draft(createRepo({
      'package.json': JSON.stringify({ scripts: { dev: 'next dev' }, dependencies: { next: '^15' }, engines: { node: '>=24' } }),
      'package-lock.json': '{}',
      '.nvmrc': '20\n',
    }));
    expect(parseCompose(result.files[COMPOSE]).services.app?.image).toBe('node:20-bookworm');
    expect(result.notes).toContain('Node 20 from .nvmrc; the preview uses node:20-bookworm.');
  });
});
