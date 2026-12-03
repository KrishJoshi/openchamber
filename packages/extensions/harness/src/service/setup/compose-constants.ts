import type { NodePackageManager } from './discovery-constants.ts';

export const COMPOSE_RUNTIMES = ['bun', 'node', 'python'] as const;

export type ComposeRuntime = (typeof COMPOSE_RUNTIMES)[number];

export const PYTHON_RUNTIME_IMAGE = 'python:3.12-slim';
export const nodeRuntimeImage = (major: number): string => `node:${major}-bookworm`;

export const SHARED_COMPOSE_RELPATH = '.harness/compose.shared.yaml';
export const COMPOSE_GENERATED_HEADER = '# Drafted by Harness setup. The preview runs it with --project-directory <worktree>.\n';

export const WORKSPACE_DIR = '/workspace';
export const WORKSPACE_BIND_MOUNT = `.:${WORKSPACE_DIR}`;
export const NODE_MODULES_DIR = 'node_modules';
export const PYTHON_VENV_DIR = '.venv';

export const HARNESS_PROJECT_NAME_VAR = '${HARNESS_PROJECT_NAME}';
export const HARNESS_KIRI_DOMAIN_VAR = '${HARNESS_KIRI_DOMAIN}';
export const HARNESS_PREVIEW_HOST_VAR = '${HARNESS_PREVIEW_HOST}';
export const SHARED_NETWORK_NAME = 'harness-${HARNESS_PROJECT_KEY}-net';

export const kiriServiceUrl = (service: string): string => `http://${service}.${HARNESS_PROJECT_NAME_VAR}.${HARNESS_KIRI_DOMAIN_VAR}`;

export const VITE_ALLOWED_HOSTS_ENV = '__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS';

export const BUN_BOOTSTRAP_COMMAND = 'command -v bun >/dev/null || npm install -g --silent bun@1';

export const COREPACK_PACKAGE_MANAGERS: readonly NodePackageManager[] = ['pnpm', 'yarn'];
export const COREPACK_ENABLE_COMMAND = 'corepack enable';
export const COREPACK_ENV = { COREPACK_ENABLE_DOWNLOAD_PROMPT: '0' } as const;

export const PYTHON_INSTALL_BOOTSTRAP = [
  { installPrefix: 'uv ', bootstrap: 'pip install -q uv' },
  { installPrefix: 'poetry ', bootstrap: 'pip install -q poetry' },
] as const;

export const GENERIC_DEV_SERVER_ENV = { HOST: '0.0.0.0' } as const;

export const APP_HEALTHCHECK_TIMING = {
  interval: '5s',
  timeout: '5s',
  retries: 6,
  start_period: '600s',
  start_interval: '3s',
} as const;

export const DB_HEALTHCHECK_TIMING = {
  interval: '3s',
  timeout: '3s',
  retries: 20,
} as const;

const jsHealthProbe = (url: string): string => (
  `fetch(${JSON.stringify(url)}).then((r)=>process.exit(r.status<500?0:1),()=>process.exit(1))`
);

const pythonHealthProbe = (url: string): string => [
  'import sys,urllib.request as u,urllib.error as e',
  'try:',
  ` u.urlopen(${JSON.stringify(url)},timeout=4)`,
  'except e.HTTPError as x:',
  ' sys.exit(1 if x.code>=500 else 0)',
  'except Exception:',
  ' sys.exit(1)',
].join('\n');

export const RUNTIME_HEALTH_INTERPRETERS = {
  bun: { argv: ['node', '-e'], probe: jsHealthProbe },
  node: { argv: ['node', '-e'], probe: jsHealthProbe },
  python: { argv: ['python', '-c'], probe: pythonHealthProbe },
} satisfies Record<ComposeRuntime, { argv: readonly string[]; probe: (url: string) => string }>;

export const DB_SERVICE_NAME = 'db';
export const DB_VOLUME_NAME = 'db-data';

export type ContainerDatabaseKind = 'postgres' | 'mysql' | 'redis';

export type ContainerDatabaseSpec = {
  image: string;
  dataDir: string;
  environment: Record<string, string>;
  healthcheck: readonly string[];
  urlEnvVar: string;
  url: (service: string) => string;
};

export const CONTAINER_DATABASE_SPECS = {
  postgres: {
    image: 'postgres:16-alpine',
    dataDir: '/var/lib/postgresql/data',
    environment: { POSTGRES_USER: 'postgres', POSTGRES_PASSWORD: 'postgres', POSTGRES_DB: 'app' },
    healthcheck: ['CMD-SHELL', 'pg_isready -U postgres -d app'],
    urlEnvVar: 'DATABASE_URL',
    url: (service: string) => `postgres://postgres:postgres@${service}:5432/app`,
  },
  mysql: {
    image: 'mysql:8.4',
    dataDir: '/var/lib/mysql',
    environment: { MYSQL_ROOT_PASSWORD: 'mysql', MYSQL_DATABASE: 'app' },
    healthcheck: ['CMD', 'mysqladmin', 'ping', '-h', '127.0.0.1', '-pmysql'],
    urlEnvVar: 'DATABASE_URL',
    url: (service: string) => `mysql://root:mysql@${service}:3306/app`,
  },
  redis: {
    image: 'redis:7-alpine',
    dataDir: '/data',
    environment: {},
    healthcheck: ['CMD', 'redis-cli', 'ping'],
    urlEnvVar: 'REDIS_URL',
    url: (service: string) => `redis://${service}:6379`,
  },
} satisfies Record<ContainerDatabaseKind, ContainerDatabaseSpec>;

export const isContainerDatabaseKind = (kind: string): kind is ContainerDatabaseKind => Object.hasOwn(CONTAINER_DATABASE_SPECS, kind);
