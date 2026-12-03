import type { DatabaseKind } from '../../shared/manifest.ts';

export const D1_STATE_DIR = '.wrangler/state';
export const D1_MARKER = 'd1_databases';
export const D1_DATABASE_NAME_PATTERN = /["']?database_name["']?\s*[:=]\s*["']([^"']+)["']/;

export const FIREBASE_CONFIG_FILE = 'firebase.json';
export const FIRESTORE_EMULATOR_HOST_ENV = 'FIRESTORE_EMULATOR_HOST';
export const FIREBASE_IMPORT_FLAG_PATTERN = /firebase\s+emulators:start[^"&|;]*?--import[= ]([^\s"'&|;]+)/;

export const PRISMA_DATASOURCE_PATTERN = /datasource\s+\w+\s*\{([^}]*)\}/;
export const PRISMA_PROVIDER_PATTERN = /provider\s*=\s*"([^"]+)"/;
export const PRISMA_FILE_URL_PATTERN = /url\s*=\s*"file:([^"]+)"/;

export const DRIZZLE_CONFIG_FILES = ['drizzle.config.ts', 'drizzle.config.js', 'drizzle.config.mjs'] as const;
export const DRIZZLE_DIALECT_PATTERN = /dialect\s*:\s*["']([a-z-]+)["']/;

export const SUPABASE_MARKERS = ['supabase/config.toml', 'supabase/migrations'] as const;
export const SUPABASE_ENV_KEY_PATTERN = /SUPABASE/;

export const ENV_TEMPLATE_FILES = [
  '.env.example',
  '.env.local.example',
  '.env.sample',
  '.env.template',
  '.dev.vars.example',
] as const;
export const DATABASE_URL_ENV_PATTERN = /^\s*(?:export\s+)?([A-Z0-9_]*(?:DATABASE|DB|POSTGRES|MYSQL|REDIS)[A-Z0-9_]*_URL)\s*=\s*["']?([a-z0-9+]+):/gim;

export const SQLITE_FILE_EXTENSIONS = ['.db', '.sqlite', '.sqlite3'] as const;

export const DIALECT_KINDS: ReadonlyArray<{ pattern: RegExp; kind: DatabaseKind }> = [
  { pattern: /^(postgres|postgresql|cockroachdb|pg)$/, kind: 'postgres' },
  { pattern: /^(mysql|mariadb|singlestore)$/, kind: 'mysql' },
  { pattern: /^(sqlite|turso|libsql|file)$/, kind: 'sqlite' },
  { pattern: /^(redis|rediss)$/, kind: 'redis' },
];

export const COMPOSE_IMAGE_KINDS: ReadonlyArray<{ pattern: RegExp; kind: DatabaseKind }> = [
  { pattern: /(^|\/)(postgres|postgis|timescaledb)[:@]?/, kind: 'postgres' },
  { pattern: /(^|\/)(mysql|mariadb)[:@]?/, kind: 'mysql' },
  { pattern: /(^|\/)(redis|valkey)[:@]?/, kind: 'redis' },
];

export const DEPENDENCY_KINDS: ReadonlyArray<{ deps: readonly string[]; kind: DatabaseKind }> = [
  { deps: ['pg', 'postgres', '@neondatabase/serverless', '@vercel/postgres'], kind: 'postgres' },
  { deps: ['mysql2', 'mysql'], kind: 'mysql' },
  { deps: ['better-sqlite3', 'sqlite3'], kind: 'sqlite' },
  { deps: ['ioredis', 'redis'], kind: 'redis' },
];

export const D1_MIGRATE_SCRIPTS = ['db:migrate:local', 'migrate:local'] as const;
export const MIGRATE_SCRIPTS = ['db:migrate', 'migrate', 'db:migrate:deploy', 'prisma:migrate'] as const;
export const PRISMA_MIGRATE_COMMAND = 'prisma migrate deploy';
export const DRIZZLE_MIGRATE_COMMAND = 'drizzle-kit migrate';
export const PRISMA_SCHEMA_RELPATH = 'prisma/schema.prisma';
