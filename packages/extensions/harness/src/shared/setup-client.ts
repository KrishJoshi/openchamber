import type { HostClient } from '@openchamber/sdk';

import type { DatabaseIsolation } from './manifest.ts';
import {
  SETUP_CONTINUE_PATH,
  SETUP_FORGET_PATH,
  SETUP_SAVE_TO_REPO_PATH,
  SETUP_START_PATH,
  SETUP_STATUS_PATH,
  type SetupActionResponse,
  setupActionResponseSchema,
  type SetupStartResponse,
  type SetupStatusResponse,
  setupStartResponseSchema,
  setupStatusResponseSchema,
} from './setup-protocol.ts';

export const fetchSetupStatus = async (host: HostClient, projectRoot: string): Promise<SetupStatusResponse> => {
  const answer = await host.serviceRequest({ method: 'GET', path: SETUP_STATUS_PATH, query: { projectRoot } });
  if (answer.status !== 200) throw new Error(`Setup status answered HTTP ${answer.status}`);
  return setupStatusResponseSchema.parse(JSON.parse(answer.body));
};

const postAction = async (host: HostClient, path: string, projectRoot: string): Promise<SetupActionResponse> => {
  const answer = await host.serviceRequest({ method: 'POST', path, body: JSON.stringify({ projectRoot }) });
  if (answer.status !== 200 && answer.status !== 400) throw new Error(`Setup action answered HTTP ${answer.status}`);
  return setupActionResponseSchema.parse(JSON.parse(answer.body));
};

export const saveSetupToRepo = (host: HostClient, projectRoot: string): Promise<SetupActionResponse> => postAction(host, SETUP_SAVE_TO_REPO_PATH, projectRoot);

export const forgetStoredSetup = (host: HostClient, projectRoot: string): Promise<SetupActionResponse> => postAction(host, SETUP_FORGET_PATH, projectRoot);

export const startSetup = async (host: HostClient, projectRoot: string, databaseIsolation?: DatabaseIsolation): Promise<SetupStartResponse> => {
  const body = databaseIsolation ? { projectRoot, databaseIsolation } : { projectRoot };
  const answer = await host.serviceRequest({ method: 'POST', path: SETUP_START_PATH, body: JSON.stringify(body) });
  if (answer.status !== 200 && answer.status !== 400) throw new Error(`Setup start answered HTTP ${answer.status}`);
  return setupStartResponseSchema.parse(JSON.parse(answer.body));
};

export const continueSetup = async (host: HostClient, projectRoot: string): Promise<SetupStartResponse> => {
  const answer = await host.serviceRequest({ method: 'POST', path: SETUP_CONTINUE_PATH, body: JSON.stringify({ projectRoot }) });
  if (answer.status !== 200 && answer.status !== 400) throw new Error(`Setup continue answered HTTP ${answer.status}`);
  return setupStartResponseSchema.parse(JSON.parse(answer.body));
};
