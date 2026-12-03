import type { GuestSessionEventRequest, ServiceSessionStatus } from '@openchamber/sdk';

import type { SessionEventListener } from '../events.ts';

export type TurnOutcome = 'finished' | 'failed' | 'timeout';
export type TurnWaiter = (sessionId: string, deadline: number) => Promise<TurnOutcome>;

export type TurnWaiterDeps = {
  subscribe: (listener: SessionEventListener) => () => void;
  status: (sessionId: string) => Promise<ServiceSessionStatus>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  pollMs: number;
  idlePollsToFinish: number;
};

const outcomeOf = (request: GuestSessionEventRequest, sessionId: string): TurnOutcome | null => {
  if (request.event.session.id !== sessionId) return null;
  if (request.event.type === 'turn-finished') return 'finished';
  if (request.event.type === 'turn-failed') return 'failed';
  return null;
};

export const createTurnWaiter = (deps: TurnWaiterDeps): TurnWaiter => (sessionId, deadline) => new Promise((resolve) => {
  let done = false;
  let unsubscribe: () => void = () => undefined;
  const finish = (outcome: TurnOutcome) => {
    if (done) return;
    done = true;
    unsubscribe();
    resolve(outcome);
  };
  unsubscribe = deps.subscribe((request) => {
    const outcome = outcomeOf(request, sessionId);
    if (outcome) finish(outcome);
  });
  const poll = async (): Promise<void> => {
    let idleStreak = 0;
    while (!done) {
      const remaining = deadline - deps.now();
      if (remaining <= 0) {
        finish('timeout');
        return;
      }
      await deps.sleep(Math.min(deps.pollMs, remaining));
      if (done) return;
      const status = await deps.status(sessionId).catch(() => null);
      idleStreak = status?.status === 'idle' ? idleStreak + 1 : 0;
      if (idleStreak >= deps.idlePollsToFinish) finish('finished');
    }
  };
  void poll();
});
