import type { HostClient } from '@openchamber/sdk';

import { PING_PATH, pingResponseSchema, type PingResponse } from './protocol.ts';

export const pingService = async (host: HostClient): Promise<PingResponse> => {
  const answer = await host.serviceRequest({ method: 'GET', path: PING_PATH });
  if (answer.status !== 200) throw new Error(`Ping answered HTTP ${answer.status}`);
  return pingResponseSchema.parse(JSON.parse(answer.body));
};
