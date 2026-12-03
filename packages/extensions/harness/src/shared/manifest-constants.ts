export const HARNESS_MANIFEST_RELPATH = '.harness/harness.json';
export const HARNESS_MANIFEST_VERSION = 1;
export const DEFAULT_PREVIEW_COMPOSE_RELPATH = '.harness/compose.yaml';
export const DEFAULT_PREVIEW_SERVICE = 'app';
export const DEFAULT_PREVIEW_HEALTH_PATH = '/';
export const DEFAULT_PREVIEW_READY_TIMEOUT_MS = 120_000;
export const DATABASE_KINDS = ['postgres', 'mysql', 'redis', 'sqlite', 'd1', 'firestore', 'other'] as const;
export const DATABASE_ISOLATIONS = ['task', 'project'] as const;
