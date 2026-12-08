import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { appendFollowLines } from './log-follow.ts';
import type { LogLine } from './logs-protocol.ts';

const line = (ts: string, raw: string, container = 'app-1'): LogLine => ({ service: 'app', container, ts, raw, level: null, structured: null });

describe('appendFollowLines', () => {
  test('skips lines already held at the cursor timestamp, keeps genuinely new ones', () => {
    const existing = [line('t1', 'a'), line('t2', 'b'), line('t2', 'c')];
    const incoming = [line('t2', 'b'), line('t2', 'c'), line('t2', 'd'), line('t3', 'e')];
    assert.deepEqual(appendFollowLines(existing, incoming, 100).lines.map((l) => l.raw), ['a', 'b', 'c', 'd', 'e']);
  });

  test('keeps repeated identical lines beyond the ones already held', () => {
    const existing = [line('t2', 'x')];
    const incoming = [line('t2', 'x'), line('t2', 'x')];
    assert.equal(appendFollowLines(existing, incoming, 100).added.length, 1);
  });

  test('drops older lines and caps to max', () => {
    const existing = [line('t5', 'a')];
    const incoming = [line('t4', 'old'), line('t6', 'b'), line('t7', 'c')];
    assert.deepEqual(appendFollowLines(existing, incoming, 2).lines.map((l) => l.raw), ['b', 'c']);
  });
});
