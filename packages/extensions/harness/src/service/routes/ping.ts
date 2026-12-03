import { PING_PATH, type PingResponse } from '../../shared/protocol.ts';
import type { Route } from '../router.ts';

export const pingRoute: Route = {
  method: 'GET',
  path: PING_PATH,
  handle: ({ version }) => {
    const body: PingResponse = { ok: true, version };
    return { status: 200, body };
  },
};
