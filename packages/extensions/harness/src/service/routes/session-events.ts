import { readSessionEventRequest, SESSION_EVENTS_PATH } from '@openchamber/sdk';

import { dispatchSessionEvent } from '../events.ts';
import type { Route, RouteResult } from '../router.ts';

const REJECTED: RouteResult = { status: 400, body: { ok: false, error: 'not a session event this service understands' } };
const ACCEPTED: RouteResult = { status: 200, body: { ok: true } };

export const sessionEventsRoute: Route = {
  method: 'POST',
  path: SESSION_EVENTS_PATH,
  handle: ({ body }) => {
    const event = readSessionEventRequest(body);
    if (!event) return REJECTED;
    dispatchSessionEvent(event);
    return ACCEPTED;
  },
};
