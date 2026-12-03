import type { GuestSessionEventRequest } from '@openchamber/sdk';

export type SessionEventListener = (event: GuestSessionEventRequest) => void | Promise<void>;

const listeners = new Set<SessionEventListener>();

export const onSessionEvent = (listener: SessionEventListener): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const dispatchSessionEvent = (event: GuestSessionEventRequest): void => {
  for (const listener of listeners) {
    void Promise.resolve()
      .then(() => listener(event))
      .catch((error: unknown) => console.error('[harness] session event listener failed', error));
  }
};
