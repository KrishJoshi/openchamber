import {
  ATTR_VALUE_MAX_CHARS,
  ATTRS_MAX_DEPTH,
  ATTRS_MAX_KEYS,
  EPOCH_MICROS_MAX,
  EPOCH_MILLIS_MAX,
  EPOCH_SECONDS_MAX,
  HEX_PREFIX,
  LEVEL_ALIASES,
  NANOS_PER_MILLI,
  OTEL_SEVERITY_LEVELS,
  PINO_LEVELS,
  SEVERITY_DIGITS,
  type LogLevel,
} from './log-parse-constants.ts';

export type LogScalar = string | number | boolean | null;
export type LogAttrs = Record<string, LogScalar>;
export type JsonRecord = Record<string, unknown>;

export const isRecord = (value: unknown): value is JsonRecord => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
);

export const pick = (record: JsonRecord, keys: readonly string[]): unknown => {
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null && record[key] !== '') return record[key];
  }
  return undefined;
};

export const asText = (value: unknown): string | null => {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
};

const clampText = (value: string): string => (value.length > ATTR_VALUE_MAX_CHARS ? `${value.slice(0, ATTR_VALUE_MAX_CHARS)}…` : value);

const fromNanos = (nanos: bigint): string | null => {
  const millis = Number(nanos / NANOS_PER_MILLI);
  return millis > 0 ? new Date(millis).toISOString() : null;
};

const fromEpochNumber = (value: number): string | null => {
  if (!Number.isFinite(value) || value <= 0) return null;
  if (value < EPOCH_SECONDS_MAX) return new Date(value * 1000).toISOString();
  if (value < EPOCH_MILLIS_MAX) return new Date(value).toISOString();
  if (value < EPOCH_MICROS_MAX) return new Date(value / 1000).toISOString();
  return new Date(value / 1e6).toISOString();
};

export const nanosToIso = (value: unknown): string | null => {
  if (typeof value === 'number') return fromEpochNumber(value);
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  return fromNanos(BigInt(value));
};

export const toIso = (value: unknown): string | null => {
  if (typeof value === 'number') return fromEpochNumber(value);
  if (typeof value !== 'string' || !value.trim()) return null;
  const trimmed = value.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) return trimmed.length >= 18 && !trimmed.includes('.') ? fromNanos(BigInt(trimmed)) : fromEpochNumber(Number(trimmed));
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
};

const fromLadder = (ladder: ReadonlyArray<readonly [number, LogLevel]>, value: number): LogLevel | null => {
  for (const [floor, level] of ladder) if (value >= floor) return level;
  return null;
};

export const levelFromText = (value: unknown): LogLevel | null => {
  const text = asText(value)?.trim().toLowerCase();
  if (!text) return null;
  return LEVEL_ALIASES[text] ?? null;
};

export const levelFromPino = (value: unknown): LogLevel | null => (
  typeof value === 'number' ? fromLadder(PINO_LEVELS, value) : levelFromText(value)
);

export const levelFromSeverityNumber = (value: unknown): LogLevel | null => {
  if (typeof value === 'number') return fromLadder(OTEL_SEVERITY_LEVELS, value);
  const digits = typeof value === 'string' ? SEVERITY_DIGITS.exec(value)?.[1] : undefined;
  return digits ? fromLadder(OTEL_SEVERITY_LEVELS, Number(digits)) : null;
};

export const levelFromAny = (value: unknown): LogLevel | null => (
  typeof value === 'number' ? levelFromPino(value) : levelFromText(value)
);

export const normalizeId = (value: unknown): string | null => {
  const text = asText(value)?.trim().replace(HEX_PREFIX, '');
  if (!text || /^0+$/.test(text)) return null;
  return text;
};

export const decodeAnyValue = (value: unknown): unknown => {
  if (!isRecord(value)) return value;
  if ('stringValue' in value) return value.stringValue;
  if ('boolValue' in value) return value.boolValue;
  if ('intValue' in value) return typeof value.intValue === 'string' ? Number(value.intValue) : value.intValue;
  if ('doubleValue' in value) return value.doubleValue;
  if ('bytesValue' in value) return value.bytesValue;
  if ('arrayValue' in value) {
    const values = isRecord(value.arrayValue) && Array.isArray(value.arrayValue.values) ? value.arrayValue.values : [];
    return values.map(decodeAnyValue);
  }
  if ('kvlistValue' in value) return decodeKeyValues(isRecord(value.kvlistValue) ? value.kvlistValue.values : undefined);
  return value;
};

const isKeyValueList = (value: unknown): value is Array<{ key: string; value?: unknown }> => (
  Array.isArray(value) && value.every((item) => isRecord(item) && typeof item.key === 'string')
);

export const decodeKeyValues = (value: unknown): JsonRecord => {
  if (isKeyValueList(value)) return Object.fromEntries(value.map((item) => [item.key, decodeAnyValue(item.value)]));
  return isRecord(value) ? value : {};
};

export const flatten = (input: unknown, prefix = '', out: LogAttrs = {}, depth = 0): LogAttrs => {
  if (Object.keys(out).length >= ATTRS_MAX_KEYS) return out;
  if (isRecord(input) && depth < ATTRS_MAX_DEPTH) {
    for (const [key, value] of Object.entries(input)) flatten(value, prefix ? `${prefix}.${key}` : key, out, depth + 1);
    return out;
  }
  if (!prefix) return out;
  if (input === null || typeof input === 'number' || typeof input === 'boolean') out[prefix] = input;
  else if (typeof input === 'string') out[prefix] = clampText(input);
  else if (input !== undefined) out[prefix] = clampText(JSON.stringify(input));
  return out;
};

export const without = (record: JsonRecord, omitted: ReadonlySet<string> | readonly string[]): JsonRecord => {
  const skip = omitted instanceof Set ? omitted : new Set(omitted);
  return Object.fromEntries(Object.entries(record).filter(([key]) => !skip.has(key)));
};

export const messageOf = (value: unknown): string => {
  if (value === undefined || value === null) return '';
  const text = asText(value);
  if (text !== null) return text;
  if (isRecord(value)) {
    const nested = asText(value.message ?? value.msg);
    if (nested !== null) return nested;
  }
  return JSON.stringify(value);
};
