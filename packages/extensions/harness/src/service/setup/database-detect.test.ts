import { afterEach, describe, expect, test } from 'bun:test';

import { detectDatabase } from './database-detect.ts';
import { cleanupRepos, createRepo, pkg } from './setup.test-support.ts';

afterEach(cleanupRepos);

const WRANGLER_D1 = `{
  // comment
  "name": "app",
  "d1_databases": [{ "binding": "DB", "database_name": "atlas-dev", "migrations_dir": "drizzle" }],
}`;

describe('detectDatabase', () => {
  test('wrangler d1 with a local migrate script', () => {
    const repo = createRepo({
      'package.json': pkg({ scripts: { 'db:migrate:local': 'wrangler d1 migrations apply atlas-dev --local', 'db:migrate': 'x' } }),
      'bun.lock': '',
      'wrangler.jsonc': WRANGLER_D1,
      'drizzle.config.ts': 'export default { dialect: "sqlite" }',
    });
    expect(detectDatabase(repo)).toEqual({
      kind: 'd1',
      service: null,
      dataPath: '.wrangler/state',
      migrate: 'bun run db:migrate:local',
      image: null,
      envHints: [],
      notes: [],
    });
  });

  test('wrangler d1 without a script falls back to wrangler migrations apply', () => {
    const repo = createRepo({
      'package.json': pkg({}),
      'pnpm-lock.yaml': '',
      'wrangler.toml': '[[d1_databases]]\nbinding = "DB"\ndatabase_name = "shop"\n',
    });
    expect(detectDatabase(repo)?.migrate).toBe('pnpm exec wrangler d1 migrations apply shop --local');
  });

  test('prisma postgres with a db:migrate script', () => {
    const repo = createRepo({
      'package.json': pkg({ scripts: { 'db:migrate': 'prisma migrate deploy' } }),
      'package-lock.json': '{}',
      'prisma/schema.prisma': 'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n',
    });
    expect(detectDatabase(repo)).toMatchObject({ kind: 'postgres', service: 'db', dataPath: null, migrate: 'npm run db:migrate', image: 'postgres:16-alpine' });
  });

  test('prisma sqlite file url becomes dataPath and migrate falls back to prisma', () => {
    const repo = createRepo({
      'package.json': pkg({}),
      'bun.lock': '',
      'prisma/schema.prisma': 'datasource db {\n  provider = "sqlite"\n  url = "file:./dev.db"\n}\n',
    });
    expect(detectDatabase(repo)).toMatchObject({ kind: 'sqlite', service: null, dataPath: 'prisma/dev.db', migrate: 'bunx prisma migrate deploy', image: null });
  });

  test('drizzle mysql dialect uses drizzle-kit migrate', () => {
    const repo = createRepo({ 'package.json': pkg({}), 'yarn.lock': '', 'drizzle.config.ts': 'export default defineConfig({ dialect: "mysql" })' });
    expect(detectDatabase(repo)).toMatchObject({ kind: 'mysql', service: 'db', migrate: 'yarn drizzle-kit migrate' });
  });

  test('existing compose postgres image is reused', () => {
    const repo = createRepo({ 'docker-compose.yml': 'services:\n  database:\n    image: postgis/postgis:15\n  web:\n    build: .\n' });
    const db = detectDatabase(repo);
    expect(db).toMatchObject({ kind: 'postgres', service: 'db', image: 'postgis/postgis:15' });
    expect(db?.notes.join(' ')).toContain('"database"');
  });

  test('supabase dir maps to postgres with supabase env hints', () => {
    const repo = createRepo({
      'supabase/migrations/0001_init.sql': 'create table x();',
      '.env.example': 'NEXT_PUBLIC_SUPABASE_URL=\nSUPABASE_SERVICE_ROLE_KEY=\nOTHER=1\n',
    });
    const db = detectDatabase(repo);
    expect(db).toMatchObject({ kind: 'postgres', service: 'db', migrate: null });
    expect(db?.envHints).toEqual(['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);
    expect(db?.notes.join(' ')).toContain('Supabase');
  });

  test('firebase firestore emulator with an import dir', () => {
    const repo = createRepo({
      'package.json': pkg({ scripts: { 'dev:emulators': 'firebase emulators:start --project p --import=.firebase-data --export-on-exit=.firebase-data' } }),
      'firebase.json': JSON.stringify({ emulators: { firestore: { port: 8080 }, pubsub: { port: 8085 } } }),
    });
    const db = detectDatabase(repo);
    expect(db).toMatchObject({ kind: 'firestore', service: null, dataPath: '.firebase-data', migrate: null, envHints: ['FIRESTORE_EMULATOR_HOST'] });
    expect(db?.notes.some((note) => note.includes('Pub/Sub'))).toBe(true);
  });

  test('DATABASE_URL scheme in an env example', () => {
    const repo = createRepo({ '.env.example': 'DATABASE_URL=mysql://u:p@localhost:3306/app\n' });
    expect(detectDatabase(repo)).toMatchObject({ kind: 'mysql', envHints: ['DATABASE_URL'] });
  });

  test('REDIS_URL in an env example', () => {
    const repo = createRepo({ '.env.example': 'REDIS_URL=redis://localhost:6379\n' });
    expect(detectDatabase(repo)).toMatchObject({ kind: 'redis', service: 'db', migrate: null, image: 'redis:7-alpine' });
  });

  test('driver dependency alone', () => {
    const repo = createRepo({ 'package.json': pkg({ dependencies: { pg: '^8' } }), 'bun.lock': '' });
    expect(detectDatabase(repo)?.kind).toBe('postgres');
  });

  test('sqlite file at the repo root', () => {
    expect(detectDatabase(createRepo({ 'app.sqlite3': '' }))).toMatchObject({ kind: 'sqlite', dataPath: 'app.sqlite3', service: null });
  });

  test('nothing detected', () => {
    expect(detectDatabase(createRepo({ 'package.json': pkg({ dependencies: { react: '19' } }) }))).toBeNull();
  });
});
