import type { NodePackageManager } from './discovery-constants.ts';

export type PreviewFramework = 'vite' | 'next' | 'wrangler' | 'node' | 'python';
export type CliFramework = Exclude<PreviewFramework, 'node' | 'python'>;

export const VITE_CONFIG_FILES = ['vite.config.ts', 'vite.config.mts', 'vite.config.js', 'vite.config.mjs'] as const;
export const NEXT_CONFIG_FILES = ['next.config.ts', 'next.config.mjs', 'next.config.js'] as const;
export const WRANGLER_CONFIG_FILES = ['wrangler.jsonc', 'wrangler.json', 'wrangler.toml'] as const;
export const EXISTING_COMPOSE_FILES = ['compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml'] as const;

export const PLAIN_VITE_DEV_SCRIPTS: readonly string[] = ['vite', 'vite dev'];

export const PREVIEW_BIND_HOST = '0.0.0.0';

export const FRAMEWORK_PREVIEW_PORTS = {
  vite: 5173,
  next: 3000,
  wrangler: 8787,
  node: 3000,
  python: 8000,
} satisfies Record<PreviewFramework, number>;

export const PREVIEW_FLAGS = {
  vite: (port: number) => `--host ${PREVIEW_BIND_HOST} --port ${port} --strictPort`,
  next: (port: number) => `-H ${PREVIEW_BIND_HOST} -p ${port}`,
  wrangler: (port: number) => `--ip ${PREVIEW_BIND_HOST} --port ${port}`,
} satisfies Record<CliFramework, (port: number) => string>;

export const FRAMEWORK_CLI_COMMANDS = {
  vite: 'vite dev',
  next: 'next dev',
  wrangler: 'wrangler dev',
} satisfies Record<CliFramework, string>;

export const FRAMEWORK_RANK = {
  vite: 0,
  next: 0,
  wrangler: 1,
  node: 2,
  python: 2,
} satisfies Record<PreviewFramework, number>;

export const PREFERRED_APP_DIR_NAMES: readonly string[] = ['web', 'app', 'frontend', 'client', 'site', 'www', 'ui'];

export const VITE_SCRIPT_PATTERN = /(^|[\s;&|('"])vite(?=[\s'"]|$)/;

export const SCRIPT_ARG_SEPARATOR = {
  bun: ' --',
  npm: ' --',
  pnpm: '',
  yarn: '',
} satisfies Record<NodePackageManager, string>;

export const DEV_SCRIPT_NAME = 'dev';

export const PYTHON_ASGI_DEPENDENCIES = ['fastapi', 'uvicorn', 'starlette'] as const;

export const PYTHON_APP_MODULE_CANDIDATES = [
  { file: 'main.py', module: 'main' },
  { file: 'app.py', module: 'app' },
  { file: 'app/main.py', module: 'app.main' },
  { file: 'src/main.py', module: 'src.main' },
  { file: 'api/main.py', module: 'api.main' },
] as const;

export const ASGI_APP_ASSIGNMENT_PATTERN = /^app\s*=\s*(FastAPI|Starlette)\(/m;

export const PYTHON_RUN_PREFIXES = [
  { installPrefix: 'uv ', runPrefix: 'uv run ' },
  { installPrefix: 'poetry ', runPrefix: 'poetry run ' },
] as const;

export const ENV_TEMPLATE_SUFFIXES = ['.example', '.sample'] as const;
export const DOTENV_PREFIX = '.env';
export const DEV_VARS_PREFIX = '.dev.vars';

export const SELF_URL_ENV_KEY_PATTERN =
  /^(?:(?:NEXT_PUBLIC|VITE|PUBLIC|REACT_APP)_)?(?:SITE|APP|BASE|PUBLIC|FRONTEND|WEB)_(?:URL|ORIGIN)$|^(?:NEXTAUTH|BETTER_AUTH|AUTH)_URL$/;

export const MAX_LISTED_SERVICES = 8;

export const API_URL_ENV_KEY_PATTERN = /(?:^|_)API(?:_BASE)?_(?:URL|ORIGIN|ENDPOINT)$/;
export const ENV_KEY_LINE_PATTERN = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/gm;
