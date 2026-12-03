import { describe, expect, test } from 'bun:test';

import type { GuestSessionEventRequest, ServiceSessionStatus } from '@openchamber/sdk';

import type { SessionEventListener } from '../events.ts';
import { createTurnWaiter, type TurnWaiterDeps } from './turn-waiter.ts';

const event = (sessionId: string, type: GuestSessionEventRequest['event']['type']): GuestSessionEventRequest => ({
  v: 1,
  requestId: 'r1',
  event: { id: 'e1', type, at: 0, session: { id: sessionId, parentId: null }, project: { directory: null }, linked: [] },
});

const never = (): Promise<void> => new Promise(() => undefined);

const deps = (overrides: Partial<TurnWaiterDeps>) => {
  const listeners = new Set<SessionEventListener>();
  const base: TurnWaiterDeps = {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    status: async (): Promise<ServiceSessionStatus> => ({ status: 'busy' }),
    sleep: never,
    now: () => 0,
    pollMs: 10,
    idlePollsToFinish: 2,
    ...overrides,
  };
  const emit = (request: GuestSessionEventRequest) => {
    for (const listener of listeners) void listener(request);
  };
  return { base, emit, listeners };
};

describe('createTurnWaiter', () => {
  test('resolves on turn-finished or turn-failed for its session only, and unsubscribes', async () => {
    const harness = deps({});
    const wait = createTurnWaiter(harness.base);
    const finished = wait('ses_1', 1_000);
    harness.emit(event('ses_other', 'turn-finished'));
    harness.emit(event('ses_1', 'turn-started'));
    harness.emit(event('ses_1', 'turn-finished'));
    expect(await finished).toBe('finished');
    expect(harness.listeners.size).toBe(0);
    const failed = wait('ses_1', 1_000);
    harness.emit(event('ses_1', 'turn-failed'));
    expect(await failed).toBe('failed');
  });

  test('falls back to consecutive idle status polls when the event was dropped', async () => {
    const statuses: ServiceSessionStatus['status'][] = ['busy', 'idle', 'idle'];
    const harness = deps({ sleep: async () => undefined, status: async () => ({ status: statuses.shift() ?? 'idle' }) });
    expect(await createTurnWaiter(harness.base)('ses_1', 1_000)).toBe('finished');
    expect(statuses).toEqual([]);
  });

  test('times out at the deadline', async () => {
    const harness = deps({ now: () => 2_000 });
    expect(await createTurnWaiter(harness.base)('ses_1', 1_000)).toBe('timeout');
  });
});
