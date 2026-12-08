import type { LogLine } from './logs-protocol.ts';

const keyOf = (line: LogLine): string => `${line.container}\u0000${line.ts}\u0000${line.raw}`;

const lastTimestamp = (lines: readonly LogLine[]): string => {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const ts = lines[index]?.ts;
    if (ts) return ts;
  }
  return '';
};

export const appendFollowLines = (existing: readonly LogLine[], incoming: readonly LogLine[], max: number): { lines: LogLine[]; added: LogLine[] } => {
  const cursor = lastTimestamp(existing);
  const pending = new Map<string, number>();
  if (cursor) {
    for (const line of existing) {
      if (line.ts === cursor) pending.set(keyOf(line), (pending.get(keyOf(line)) ?? 0) + 1);
    }
  }
  const fresh = incoming.filter((line) => {
    if (!cursor || !line.ts || line.ts > cursor) return true;
    if (line.ts < cursor) return false;
    const remaining = pending.get(keyOf(line)) ?? 0;
    if (remaining === 0) return true;
    pending.set(keyOf(line), remaining - 1);
    return false;
  });
  const merged = [...existing, ...fresh];
  return { lines: merged.length > max ? merged.slice(merged.length - max) : merged, added: fresh };
};
