export const LOG_LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export const LOG_FORMATS = ['otel', 'pino', 'bunyan', 'winston', 'json', 'logfmt', 'text'] as const;
export type LogFormat = (typeof LOG_FORMATS)[number];

export const LEVEL_ALIASES: Readonly<Record<string, LogLevel>> = {
  trace: 'trace', trc: 'trace', silly: 'trace', finest: 'trace',
  debug: 'debug', dbg: 'debug', verbose: 'debug', fine: 'debug',
  info: 'info', information: 'info', informational: 'info', notice: 'info', http: 'info', inf: 'info', log: 'info',
  warn: 'warn', warning: 'warn', wrn: 'warn',
  error: 'error', err: 'error', eror: 'error', severe: 'error',
  fatal: 'fatal', critical: 'fatal', crit: 'fatal', alert: 'fatal', emerg: 'fatal', emergency: 'fatal', panic: 'fatal', dpanic: 'fatal',
};

export const PINO_LEVELS: ReadonlyArray<readonly [number, LogLevel]> = [
  [60, 'fatal'], [50, 'error'], [40, 'warn'], [30, 'info'], [20, 'debug'], [10, 'trace'],
];

export const OTEL_SEVERITY_LEVELS: ReadonlyArray<readonly [number, LogLevel]> = [
  [21, 'fatal'], [17, 'error'], [13, 'warn'], [9, 'info'], [5, 'debug'], [1, 'trace'],
];

export const LEVEL_KEYS = ['level', 'severity', 'lvl', 'loglevel', 'log.level', 'levelname', 'severity_text', 'severityText'] as const;
export const MESSAGE_KEYS = ['msg', 'message', 'event', 'body', 'text'] as const;
export const TIME_KEYS = ['timestamp', 'time', 'ts', '@timestamp', 't', 'date', 'datetime', 'asctime'] as const;
export const TRACE_KEYS = ['traceId', 'trace_id', 'traceID', 'trace.id', 'dd.trace_id', 'logging.googleapis.com/trace'] as const;
export const SPAN_KEYS = ['spanId', 'span_id', 'spanID', 'span.id', 'dd.span_id', 'logging.googleapis.com/spanId'] as const;

export const OTEL_TIME_NANO_KEYS = ['timeUnixNano', 'time_unix_nano', 'observedTimeUnixNano', 'observed_time_unix_nano'] as const;
export const OTEL_TIME_KEYS = ['timestamp', 'observedTimestamp', 'observed_timestamp'] as const;
export const OTEL_SEVERITY_TEXT_KEYS = ['severityText', 'severity_text'] as const;
export const OTEL_SEVERITY_NUMBER_KEYS = ['severityNumber', 'severity_number'] as const;
export const OTEL_ENVELOPE_KEYS = ['resourceLogs', 'resource_logs'] as const;
export const OTEL_SCOPE_KEYS = ['scopeLogs', 'scope_logs', 'instrumentationLibraryLogs'] as const;
export const OTEL_RECORD_KEYS = ['logRecords', 'log_records'] as const;
export const OTEL_OMITTED_KEYS: ReadonlySet<string> = new Set([
  'body', 'attributes', 'resource', 'traceFlags', 'trace_flags', 'flags', 'droppedAttributesCount', 'dropped_attributes',
  'instrumentationScope', 'instrumentation_scope', 'scope',
  ...OTEL_TIME_NANO_KEYS, ...OTEL_TIME_KEYS, ...OTEL_SEVERITY_TEXT_KEYS, ...OTEL_SEVERITY_NUMBER_KEYS, ...TRACE_KEYS, ...SPAN_KEYS,
]);

export const BUNYAN_OMITTED_KEYS: ReadonlySet<string> = new Set(['v', 'level', 'msg', 'time']);
export const PINO_OMITTED_KEYS: ReadonlySet<string> = new Set(['level', 'msg', 'time']);

export const LOGFMT_PAIR = /([A-Za-z_][\w.\-/@]*)=("(?:[^"\\]|\\.)*"|[^\s"]*)/g;
export const LOGFMT_MIN_PAIRS = 2;
export const TEXT_LEVEL_SCAN_CHARS = 64;
export const TEXT_LEVEL_PATTERN = /(?:^|[\s[(|:])(TRACE|DEBUG|INFO|NOTICE|WARN|WARNING|ERROR|ERR|FATAL|CRITICAL|PANIC)(?=$|[\s\]):|])/;
export const HEX_PREFIX = /^0x/i;
export const SEVERITY_DIGITS = /(\d+)/;

export const ATTRS_MAX_KEYS = 200;
export const ATTRS_MAX_DEPTH = 5;
export const ATTR_VALUE_MAX_CHARS = 4_000;

export const EPOCH_SECONDS_MAX = 1e11;
export const EPOCH_MILLIS_MAX = 1e14;
export const EPOCH_MICROS_MAX = 1e17;
export const NANOS_PER_MILLI = 1_000_000n;
