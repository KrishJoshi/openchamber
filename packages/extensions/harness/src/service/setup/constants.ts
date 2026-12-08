export const SETUP_MAX_REPAIR_ATTEMPTS = 3;
export const SETUP_TOTAL_TIMEOUT_MS = 30 * 60_000;
export const SETUP_MULTI_SERVICE_TIMEOUT_MS = 45 * 60_000;
export const SETUP_MULTI_SERVICE_THRESHOLD = 2;
export const SETUP_COMMAND_TIMEOUT_MS = 15 * 60_000;
export const SETUP_GIT_TIMEOUT_MS = 120_000;
export const SETUP_TURN_POLL_MS = 15_000;
export const SETUP_IDLE_POLLS_TO_FINISH = 2;

export const SETUP_BRANCH_BASE = 'harness/setup';
export const SETUP_BRANCH_MAX_SUFFIX = 50;
export const SETUP_COMMIT_MESSAGE = 'harness: add harness setup';
export const SETUP_SESSION_TITLE = 'Harness setup';
export const SETUP_WORKTREES_DIR = 'worktrees';
export const SETUP_STORE_FILE = 'setup-status.json';
export const SETUP_GIT_AUTHOR_ENV = { GIT_AUTHOR_NAME: 'Harness', GIT_AUTHOR_EMAIL: 'harness@openchamber.local' } as const;

export const SETUP_OUTPUT_MAX_CHARS = 64_000;
export const SETUP_FAILURE_TAIL_CHARS = 4_000;
export const SETUP_SUMMARY_MAX_CHARS = 300;
export const SETUP_PREVIEW_LOG_TAIL = 120;
export const SETUP_JSON_INDENT = 2;

export const SETUP_KEY_UNSAFE_CHARS = /[^a-z0-9]/g;
export const SETUP_AGENT_KEY_PREFIX = 'setup';
export const SETUP_SECONDARY_KEY_PREFIX = 'b';
export const KIRI_PROJECT_PREFIX = 'harness-';
export const KIRI_DOMAINS = ['kiri.local', 'kiri.localhost'] as const;
export const KIRI_DOMAIN_PROBE_HOST = 'harness-probe';
export const KIRI_DOMAIN_PROBE_TIMEOUT_MS = 2_000;
export const KIRI_SHARED_NETWORK_ALIAS = 'harness-shared';

export const CHECK_ACTION_IDS = ['typecheck', 'lint', 'test'] as const;

export const PROJECT_CONFIG_RELPATH = '.openchamber/project.json';
export const PROJECT_CONFIG_VERSION = 1;
export const ROOT_PROJECT_PATH_ENV = 'ROOT_PROJECT_PATH';
export const ROOT_WORKTREE_PATH_ENV = 'ROOT_WORKTREE_PATH';

export const CHECK_ACTIONS = {
  typecheck: { name: 'Typecheck', icon: 'code' },
  lint: { name: 'Lint', icon: 'lint' },
  test: { name: 'Test', icon: 'flask' },
} as const;

export const SETUP_KIRI_UNAVAILABLE_MESSAGE =
  'Kiri is not available, so the preview can\'t be verified. Open Kiri (or run `kiri engine start`), then re-run setup.';
export const SETUP_PREVIEW_UNREGISTERED_MESSAGE = 'The Harness preview controller is not running, so the preview can\'t be verified.';
export const setupTimedOutMessage = (timeoutMs: number): string => `Setup ran past its ${Math.round(timeoutMs / 60_000)} minute limit.`;
export const SETUP_NOTHING_TO_CONTINUE_MESSAGE = 'There is no interrupted setup to continue for this project; re-run setup instead.';
export const SETUP_NO_CHECKS_OUTPUT = 'No check actions configured.';
export const SETUP_PREVIEW_SKIPPED_OUTPUT = 'Manifest has no preview; skipped.';
export const SETUP_LOGIN_SHELL_FALLBACK = '/bin/zsh';
export const SETUP_LOGIN_SHELL_TIMEOUT_MS = 5_000;
export const PATH_MARKER_START = '__HARNESS_PATH_START__';
export const PATH_MARKER_END = '__HARNESS_PATH_END__';
export const SETUP_REPORT_WAIT_MS = 5 * 60_000;
export const SETUP_CONFIG_SAVED_SUMMARY = 'Saved the worktree commands and actions to your OpenChamber project settings (not the repository).';
