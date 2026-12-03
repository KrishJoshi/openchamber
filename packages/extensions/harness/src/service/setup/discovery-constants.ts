export const WORKSPACE_SCAN_ROOTS = ['apps', 'packages', 'src'] as const;

export const KNOWN_FILES = [
  'package.json',
  'pyproject.toml',
  'Cargo.toml',
  'go.mod',
  'bun.lock',
  'bun.lockb',
  'pnpm-lock.yaml',
  'package-lock.json',
  'yarn.lock',
  'uv.lock',
  'poetry.lock',
  'requirements.txt',
  'tsconfig.json',
  'vite.config.ts',
  'vite.config.mts',
  'vite.config.js',
  'vite.config.mjs',
  'next.config.ts',
  'next.config.mjs',
  'next.config.js',
  'wrangler.jsonc',
  'wrangler.json',
  'wrangler.toml',
  'drizzle.config.ts',
  'Dockerfile',
  'compose.yaml',
  'docker-compose.yml',
  'prisma/schema.prisma',
  '.env',
  '.env.local',
  '.dev.vars',
] as const;

export const DEFAULT_ENV_COPY_PATHS = ['.env', '.env.local', '.dev.vars'] as const;

export const ENV_EXAMPLE_SUFFIX = '.example';
export const ENV_FILE_PREFIXES = ['.env', '.dev.vars'] as const;

export const LOCKFILE_PACKAGE_MANAGERS = [
  { lockfile: 'bun.lock', pm: 'bun' },
  { lockfile: 'bun.lockb', pm: 'bun' },
  { lockfile: 'pnpm-lock.yaml', pm: 'pnpm' },
  { lockfile: 'yarn.lock', pm: 'yarn' },
  { lockfile: 'package-lock.json', pm: 'npm' },
] as const;

export type NodePackageManager = (typeof LOCKFILE_PACKAGE_MANAGERS)[number]['pm'];

export const PACKAGE_MANAGER_FIELD_PREFIXES: ReadonlyArray<{ prefix: string; pm: NodePackageManager }> = [
  { prefix: 'bun@', pm: 'bun' },
  { prefix: 'pnpm@', pm: 'pnpm' },
  { prefix: 'yarn@', pm: 'yarn' },
  { prefix: 'npm@', pm: 'npm' },
];

export const EXEC_PREFIXES = {
  bun: 'bunx',
  pnpm: 'pnpm exec',
  yarn: 'yarn',
  npm: 'npx',
} satisfies Record<NodePackageManager, string>;

export const TYPECHECK_SCRIPT_CANDIDATES = ['typecheck', 'type-check', 'check:types', 'tsc'] as const;
export const LINT_SCRIPT_CANDIDATES = ['lint', 'lint:check', 'eslint', 'check:lint'] as const;
export const TEST_SCRIPT_CANDIDATES = ['test', 'test:unit', 'test:ci', 'vitest'] as const;
export const SETUP_SCRIPT_CANDIDATES = [
  'setup',
  'db:migrate:local',
  'migrate:local',
  'db:migrate',
  'cf:types',
  'prisma:generate',
  'codegen',
  'generate',
] as const;

export const NODE_WEB_DEPENDENCIES = [
  'next',
  'vite',
  'wrangler',
  '@cloudflare/workers-types',
  'hono',
  'express',
  'fastify',
  'koa',
  'astro',
  '@sveltejs/kit',
  '@remix-run/node',
  'react-scripts',
] as const;

export const NPM_DEFAULT_NO_TEST_MARKER = 'no test specified';
export const PRISMA_SCHEMA_FILE = 'prisma/schema.prisma';
export const TSCONFIG_FILE = 'tsconfig.json';
export const PYTHON_TESTS_DIR = 'tests';
