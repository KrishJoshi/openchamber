import type { GuestTone } from '@openchamber/sdk';

import type { PreviewStatus } from '../../shared/preview-protocol.ts';

export const DEFAULT_KIRI_BIN = 'kiri';
export const KIRI_APP_BIN = '/Applications/Kiri.app/Contents/MacOS/kiri';
export const GIT_BIN = 'git';
export const KIRI_PROJECT_PREFIX = 'harness-';
export const KIRI_SHARED_PROJECT_SUFFIX = '-shared';
export const KIRI_SHARED_NETWORK_SUFFIX = '-net';
export const KIRI_SHARED_NETWORK_ALIAS = 'harness-shared';
export const KIRI_DOMAINS = ['kiri.local', 'kiri.localhost'] as const;
export const KIRI_DOMAIN_PROBE_HOST = 'harness-probe';
export const KIRI_DOMAIN_PROBE_TIMEOUT_MS = 2_000;
export const KIRI_KEY_LENGTH = 12;
export const KIRI_KEY_UNSAFE_CHARS = /[^a-z0-9]/g;
export const DEFAULT_EXEC_TIMEOUT_MS = 120_000;
export const KIRI_UP_TIMEOUT_MS = 900_000;
export const KIRI_PULL_TIMEOUT_MS = 1_800_000;
export const EXEC_NOT_FOUND_EXIT_CODE = 127;
export const KIRI_NOT_AVAILABLE_ERROR = 'kiri is not installed or not running — open Kiri (or run `kiri engine start`)';

export const SHARED_COMPOSE_RELPATH = '.harness/compose.shared.yaml';
export const CONTAINER_WORKSPACE_DIR = '/workspace';
export const PREVIEWS_DIR_NAME = 'previews';
export const PROJECTS_DIR_NAME = 'projects';
export const PREVIEW_OVERRIDE_FILE_NAME = 'override.yaml';
export const PREVIEW_MIGRATED_MARKER = 'migrated';
export const SHARED_DATA_DIR_NAME = 'data';
export const SHARED_MIGRATED_MARKER = 'shared-migrated';
export const PREVIEW_STATE_FILE_NAME = 'previews.json';

export const PREVIEW_READY_POLL_MS = 1_000;
export const PREVIEW_READY_FETCH_TIMEOUT_MS = 2_000;
export const PREVIEW_READY_MIN_ERROR_STATUS = 500;
export const PREVIEW_LOG_TAIL_LINES = 40;
export const PREVIEW_LOG_TAIL_MAX = 2_000;

export const PREVIEW_IDLE_STOP_MS = 30 * 60_000;
export const PREVIEW_RECONCILE_INTERVAL_MS = 10_000;
export const PREVIEW_MAX_CONCURRENT_STARTS = 2;
export const PREVIEW_ROUTE_SETTLE_MS = 1_500;
export const PREVIEW_LAZY_START_EVENTS: ReadonlySet<string> = new Set(['session-created', 'turn-started']);

export const PREVIEW_INSTRUCTIONS_LOG_TAIL = 100;
export const MS_PER_MINUTE = 60_000;

export const PREVIEW_MARKS = {
  starting: { icon: 'loader-4', tone: 'info', label: 'Preview starting' },
  running: { icon: 'global', tone: 'success', label: 'Preview running' },
  stopped: { icon: 'pause-circle', tone: 'neutral', label: 'Preview idle (starts on the next turn)' },
  error: { icon: 'error-warning', tone: 'error', label: 'Preview failed' },
} as const satisfies Record<Exclude<PreviewStatus, 'none'>, { icon: string; tone: GuestTone; label: string }>;

export const HARNESS_MOUNT_FILE_NAME = 'harness-mount.yaml';
export const COMPOSE_CONFIG_JSON_ARGS: readonly string[] = ['config', '--format', 'json'];
