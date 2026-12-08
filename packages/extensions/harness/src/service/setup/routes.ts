import { randomBytes } from 'node:crypto';
import path from 'node:path';

import type { ServiceHost } from '@openchamber/sdk';

import {
  SETUP_CONTINUE_PATH,
  SETUP_EVENT_TOPIC,
  SETUP_START_PATH,
  SETUP_STATUS_PATH,
  setupContinueRequestSchema,
  setupStartRequestSchema,
  type SetupStartResponse,
  type SetupStatusResponse,
} from '../../shared/setup-protocol.ts';
import { onSessionEvent } from '../events.ts';
import { getPreviewController } from '../preview/contract.ts';
import type { Route, RouteResult } from '../router.ts';
import { harnessDataDir, storedSetupService } from '../stored-setup/instance.ts';
import { resolveProjectRoot } from '../stored-setup/project-root.ts';
import { summarizeStoredSetup } from '../stored-setup/summary.ts';
import {
  SETUP_COMMAND_TIMEOUT_MS,
  SETUP_IDLE_POLLS_TO_FINISH,
  SETUP_MAX_REPAIR_ATTEMPTS,
  SETUP_PREVIEW_LOG_TAIL,
  SETUP_STORE_FILE,
  SETUP_TURN_POLL_MS,
} from './constants.ts';
import { detectKiriDomain } from './kiri-domain.ts';
import { parseJsonSafe } from './repo-scanner.ts';
import { SetupRunner } from './setup-runner.ts';
import { SetupStore } from './setup-store.ts';
import { SetupValidator } from './setup-validator.ts';
import { setupWallTimeMs } from './setup-workspace.ts';
import { runCommand } from './shell.ts';
import { createTurnWaiter } from './turn-waiter.ts';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => {
  setTimeout(resolve, ms).unref();
});

const previewController = () => {
  try {
    return getPreviewController();
  } catch {
    return null;
  }
};

let runner: SetupRunner | null = null;

const runnerFor = (host: ServiceHost): SetupRunner => {
  if (runner) return runner;
  const dataDir = harnessDataDir();
  runner = new SetupRunner({
    sessions: host.sessions,
    publish: (record) => {
      host.emit(SETUP_EVENT_TOPIC, { record }).catch(() => undefined);
    },
    store: new SetupStore(path.join(dataDir, SETUP_STORE_FILE)),
    run: runCommand,
    preview: previewController,
    stored: storedSetupService(host, dataDir),
    createValidator: () => new SetupValidator({ run: runCommand, preview: previewController, commandTimeoutMs: SETUP_COMMAND_TIMEOUT_MS, logTail: SETUP_PREVIEW_LOG_TAIL }),
    waitForTurn: createTurnWaiter({
      subscribe: onSessionEvent,
      status: (sessionId) => host.sessions.status(sessionId),
      sleep,
      now: Date.now,
      pollMs: SETUP_TURN_POLL_MS,
      idlePollsToFinish: SETUP_IDLE_POLLS_TO_FINISH,
    }),
    detectDomain: detectKiriDomain,
    now: Date.now,
    randomKey: () => randomBytes(4).toString('hex').slice(0, 7),
    dataDir,
    maxRepairs: SETUP_MAX_REPAIR_ATTEMPTS,
    wallTimeMs: setupWallTimeMs,
  });
  return runner;
};

const badRequest = (error: string): RouteResult => ({ status: 400, body: { error } });

const dropRepoDuplicates = (host: Pick<ServiceHost, 'projects'>, projectRoot: string) => (
  storedSetupService(host).dropRepoDuplicates(projectRoot).catch((cause: unknown) => {
    console.error(`[harness] dropping the repository's duplicate setup commands for ${projectRoot} failed: ${cause instanceof Error ? cause.message : String(cause)}`);
    return null;
  })
);

export const setupRoutes: readonly Route[] = [
  {
    method: 'POST',
    path: SETUP_START_PATH,
    handle: async ({ host, body }) => {
      const parsed = setupStartRequestSchema.safeParse(parseJsonSafe(body));
      if (!parsed.success) return badRequest('projectRoot is required');
      await dropRepoDuplicates(host, await resolveProjectRoot(parsed.data.projectRoot));
      const response: SetupStartResponse = await runnerFor(host).start(parsed.data);
      return { status: response.state === 'error' ? 400 : 200, body: response };
    },
  },
  {
    method: 'POST',
    path: SETUP_CONTINUE_PATH,
    handle: async ({ host, body }) => {
      const parsed = setupContinueRequestSchema.safeParse(parseJsonSafe(body));
      if (!parsed.success) return badRequest('projectRoot is required');
      const response: SetupStartResponse = await runnerFor(host).continue(parsed.data);
      return { status: response.state === 'error' ? 400 : 200, body: response };
    },
  },
  {
    method: 'GET',
    path: SETUP_STATUS_PATH,
    handle: async ({ host, query }) => {
      const projectRoot = query.get('projectRoot')?.trim();
      if (!projectRoot) return badRequest('projectRoot is required');
      const record = await runnerFor(host).status(projectRoot);
      const root = record?.projectRoot ?? await resolveProjectRoot(projectRoot);
      const stored = await dropRepoDuplicates(host, root) ?? await storedSetupService(host).read(root);
      const response: SetupStatusResponse = { record, stored: summarizeStoredSetup(stored) };
      return { status: 200, body: response };
    },
  },
];
