import type { Tone } from '@openchamber/sdk/ui';

import type { LogLevel } from '../shared/log-parse-constants.ts';

export const LOGS_POLL_MS = 2_000;
export const LOGS_SERVICES_REFRESH_EVERY = 5;
export const LOGS_SEARCH_DEBOUNCE_MS = 300;
export const LOGS_CLIENT_MAX_LINES = 2_000;
export const LOGS_RENDER_MAX_ROWS = 500;
export const LOGS_FOLLOW_THRESHOLD_PX = 32;
export const LOGS_ALL_TAB = 'all';

export const LEVEL_FILTERS = ['error', 'warn', 'info', 'debug', 'other'] as const;
export type LevelFilter = (typeof LEVEL_FILTERS)[number];

export const LEVEL_FILTER_OF: Readonly<Record<LogLevel, LevelFilter>> = {
  fatal: 'error',
  error: 'error',
  warn: 'warn',
  info: 'info',
  debug: 'debug',
  trace: 'debug',
};

export const LEVEL_TONES: Readonly<Record<LogLevel, string>> = {
  fatal: 'var(--oc-error-text, var(--oc-error))',
  error: 'var(--oc-error-text, var(--oc-error))',
  warn: 'var(--oc-warning-text, var(--oc-warning))',
  info: 'var(--oc-info-text, var(--oc-info))',
  debug: 'var(--oc-muted)',
  trace: 'var(--oc-muted)',
};

export const CONTAINER_STATE_TONES: Readonly<Record<string, Tone>> = {
  running: 'success',
  restarting: 'warning',
  paused: 'warning',
  created: 'info',
  exited: 'error',
  dead: 'error',
  removing: 'warning',
};
export const LOGS_CLIPBOARD_MAX_CHARS = 32_000;
