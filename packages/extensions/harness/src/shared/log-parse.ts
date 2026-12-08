import {
  BUNYAN_OMITTED_KEYS,
  LEVEL_KEYS,
  LOGFMT_MIN_PAIRS,
  LOGFMT_PAIR,
  MESSAGE_KEYS,
  OTEL_ENVELOPE_KEYS,
  OTEL_OMITTED_KEYS,
  OTEL_RECORD_KEYS,
  OTEL_SCOPE_KEYS,
  OTEL_SEVERITY_NUMBER_KEYS,
  OTEL_SEVERITY_TEXT_KEYS,
  OTEL_TIME_KEYS,
  OTEL_TIME_NANO_KEYS,
  PINO_OMITTED_KEYS,
  SPAN_KEYS,
  TEXT_LEVEL_PATTERN,
  TEXT_LEVEL_SCAN_CHARS,
  TIME_KEYS,
  TRACE_KEYS,
  type LogFormat,
  type LogLevel,
} from './log-parse-constants.ts';
import {
  asText,
  decodeAnyValue,
  decodeKeyValues,
  flatten,
  isRecord,
  levelFromAny,
  levelFromPino,
  levelFromSeverityNumber,
  levelFromText,
  messageOf,
  nanosToIso,
  normalizeId,
  pick,
  toIso,
  without,
  type JsonRecord,
  type LogAttrs,
} from './log-values.ts';

export type { LogFormat, LogLevel } from './log-parse-constants.ts';
export type { LogAttrs, LogScalar } from './log-values.ts';

export type StructuredLog = {
  ts: string | null;
  level: LogLevel | null;
  message: string;
  traceId: string | null;
  spanId: string | null;
  attrs: LogAttrs;
  resource: LogAttrs;
  format: LogFormat;
};

const parseJsonObject = (text: string): JsonRecord | null => {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null;
  try {
    const value: unknown = JSON.parse(trimmed);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
};

const firstEnvelopeRecord = (record: JsonRecord): { record: JsonRecord; resource: JsonRecord } | null => {
  const resourceLogs = pick(record, OTEL_ENVELOPE_KEYS);
  if (!Array.isArray(resourceLogs)) return null;
  for (const resourceLog of resourceLogs) {
    if (!isRecord(resourceLog)) continue;
    const resource = isRecord(resourceLog.resource) ? decodeKeyValues(resourceLog.resource.attributes) : {};
    const scopes = pick(resourceLog, OTEL_SCOPE_KEYS);
    for (const scope of Array.isArray(scopes) ? scopes : []) {
      const records = isRecord(scope) ? pick(scope, OTEL_RECORD_KEYS) : undefined;
      const first: unknown = Array.isArray(records) ? records[0] : undefined;
      if (isRecord(first)) return { record: first, resource };
    }
  }
  return null;
};

const isOtelRecord = (record: JsonRecord): boolean => {
  if (pick(record, OTEL_SEVERITY_NUMBER_KEYS) !== undefined || pick(record, OTEL_TIME_NANO_KEYS) !== undefined) return true;
  if (!('body' in record)) return false;
  return pick(record, OTEL_SEVERITY_TEXT_KEYS) !== undefined
    || Array.isArray(record.attributes)
    || isRecord(record.resource)
    || pick(record, TRACE_KEYS) !== undefined;
};

const otelResource = (record: JsonRecord): JsonRecord => {
  const resource = record.resource;
  if (!isRecord(resource)) return {};
  if ('attributes' in resource) return decodeKeyValues(resource.attributes);
  return resource;
};

const parseOtel = (record: JsonRecord, envelopeResource: JsonRecord = {}): StructuredLog => {
  const body = decodeAnyValue(record.body);
  const extra = flatten(without(record, OTEL_OMITTED_KEYS));
  return {
    ts: nanosToIso(pick(record, OTEL_TIME_NANO_KEYS)) ?? toIso(pick(record, OTEL_TIME_KEYS)),
    level: levelFromText(pick(record, OTEL_SEVERITY_TEXT_KEYS)) ?? levelFromSeverityNumber(pick(record, OTEL_SEVERITY_NUMBER_KEYS)),
    message: messageOf(body),
    traceId: normalizeId(pick(record, TRACE_KEYS)),
    spanId: normalizeId(pick(record, SPAN_KEYS)),
    attrs: { ...extra, ...flatten(decodeKeyValues(record.attributes)), ...(isRecord(body) ? flatten(body, 'body') : {}) },
    resource: flatten({ ...envelopeResource, ...otelResource(record) }),
    format: 'otel',
  };
};

const genericResource = (record: JsonRecord): LogAttrs => (isRecord(record.resource) ? flatten(otelResource(record)) : {});

const commonFields = (record: JsonRecord, omitted: ReadonlySet<string>): Pick<StructuredLog, 'traceId' | 'spanId' | 'attrs' | 'resource'> => ({
  traceId: normalizeId(pick(record, TRACE_KEYS)),
  spanId: normalizeId(pick(record, SPAN_KEYS)),
  attrs: flatten(without(record, new Set([...omitted, ...TRACE_KEYS, ...SPAN_KEYS, 'resource']))),
  resource: genericResource(record),
});

const isBunyan = (record: JsonRecord): boolean => (
  typeof record.v === 'number' && typeof record.level === 'number' && typeof record.name === 'string' && 'msg' in record
);

const isPino = (record: JsonRecord): boolean => (
  typeof record.level === 'number' && ('msg' in record || typeof record.time === 'number')
);

const isWinston = (record: JsonRecord): boolean => (
  typeof record.level === 'string' && 'message' in record && !('msg' in record)
);

const parseNumericLevelRecord = (record: JsonRecord, format: 'pino' | 'bunyan'): StructuredLog => ({
  ts: toIso(record.time),
  level: levelFromPino(record.level),
  message: messageOf(record.msg ?? record.message),
  ...commonFields(record, format === 'bunyan' ? BUNYAN_OMITTED_KEYS : PINO_OMITTED_KEYS),
  format,
});

const presentKey = (record: JsonRecord, keys: readonly string[]): string | undefined => (
  keys.find((key) => record[key] !== undefined && record[key] !== null && record[key] !== '')
);

const parseGenericJson = (record: JsonRecord, format: 'winston' | 'json'): StructuredLog => {
  const levelKey = presentKey(record, LEVEL_KEYS);
  const messageKey = presentKey(record, MESSAGE_KEYS);
  const timeKey = presentKey(record, TIME_KEYS);
  const omitted = new Set([levelKey, messageKey, timeKey].filter((key): key is string => key !== undefined));
  return {
    ts: timeKey ? toIso(record[timeKey]) : null,
    level: levelKey ? levelFromAny(record[levelKey]) : null,
    message: messageKey ? messageOf(record[messageKey]) : '',
    ...commonFields(record, omitted),
    format,
  };
};

const parseJsonRecord = (record: JsonRecord): StructuredLog => {
  const envelope = firstEnvelopeRecord(record);
  if (envelope) return parseOtel(envelope.record, envelope.resource);
  if (isOtelRecord(record)) return parseOtel(record);
  if (isBunyan(record)) return parseNumericLevelRecord(record, 'bunyan');
  if (isPino(record)) return parseNumericLevelRecord(record, 'pino');
  return parseGenericJson(record, isWinston(record) ? 'winston' : 'json');
};

const unquote = (value: string): string => {
  if (!value.startsWith('"')) return value;
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === 'string' ? parsed : value;
  } catch {
    return value.slice(1, -1);
  }
};

const parseLogfmt = (text: string): StructuredLog | null => {
  const trimmed = text.trim();
  if (trimmed.replace(LOGFMT_PAIR, '').trim() !== '') return null;
  const pairs: JsonRecord = {};
  for (const [, key, value] of trimmed.matchAll(LOGFMT_PAIR)) {
    if (key && value !== undefined) pairs[key] = unquote(value);
  }
  if (Object.keys(pairs).length < LOGFMT_MIN_PAIRS) return null;
  return { ...parseGenericJson(pairs, 'json'), format: 'logfmt' };
};

export const textLevel = (text: string): LogLevel | null => {
  const match = TEXT_LEVEL_PATTERN.exec(text.slice(0, TEXT_LEVEL_SCAN_CHARS));
  return match?.[1] ? levelFromText(match[1]) : null;
};

export const parseLogMessage = (text: string): StructuredLog => {
  const json = parseJsonObject(text);
  if (json) return parseJsonRecord(json);
  const logfmt = parseLogfmt(text);
  if (logfmt) return logfmt;
  return { ts: null, level: textLevel(text), message: text, traceId: null, spanId: null, attrs: {}, resource: {}, format: 'text' };
};

export const structuredText = (log: StructuredLog): string => [
  log.message,
  log.traceId ?? '',
  log.spanId ?? '',
  ...Object.entries(log.attrs).map(([key, value]) => `${key}=${asText(value) ?? ''}`),
  ...Object.entries(log.resource).map(([key, value]) => `${key}=${asText(value) ?? ''}`),
].join('\n');
