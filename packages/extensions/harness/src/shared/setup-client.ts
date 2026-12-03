import type { HostClient } from '@openchamber/sdk';

import type { DatabaseIsolation } from './manifest.ts';
import {
  SETUP_CONTINUE_PATH,
  SETUP_START_PATH,
  SETUP_STATUS_PATH,
  type SetupRecord,
  type SetupStartResponse,
  setupStartResponseSchema,
  setupStatusResponseSchema,
} from './setup-protocol.ts';

export const fetchSetupStatus = async (host: HostClient, projectRoot: string): Promise<SetupRecord | null> => {
  const answer = await host.serviceRequest({ method: 'GET', path: SETUP_STATUS_PATH, query: { projectRoot } });
  if (answer.status !== 200) throw new Error(`Setup status answered HTTP ${answer.status}`);
  return setupStatusResponseSchema.parse(JSON.parse(answer.body)).record;
};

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
