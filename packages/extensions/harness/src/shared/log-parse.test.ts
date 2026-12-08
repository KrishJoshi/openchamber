import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { parseLogMessage, structuredText } from './log-parse.ts';

describe('parseLogMessage', () => {
  test('OTLP JSON log record with AnyValue attributes and nano timestamps', () => {
    const line = JSON.stringify({
      timeUnixNano: '1733650000123456789',
      severityNumber: 17,
      severityText: 'ERROR',
      body: { stringValue: 'payment failed' },
      attributes: [
        { key: 'http.status_code', value: { intValue: '502' } },
        { key: 'retry', value: { boolValue: true } },
        { key: 'tags', value: { arrayValue: { values: [{ stringValue: 'a' }, { stringValue: 'b' }] } } },
      ],
      traceId: '5b8efff798038103d269b633813fc60c',
      spanId: 'eee19b7ec3c1b174',
    });
    const log = parseLogMessage(line);
    assert.equal(log.format, 'otel');
    assert.equal(log.level, 'error');
    assert.equal(log.message, 'payment failed');
    assert.equal(log.ts, '2024-12-08T09:26:40.123Z');
    assert.equal(log.traceId, '5b8efff798038103d269b633813fc60c');
    assert.equal(log.spanId, 'eee19b7ec3c1b174');
    assert.deepEqual(log.attrs, { 'http.status_code': 502, retry: true, tags: '["a","b"]' });
  });

  test('OTLP export envelope takes the first record and its resource', () => {
    const line = JSON.stringify({
      resourceLogs: [{
        resource: { attributes: [{ key: 'service.name', value: { stringValue: 'checkout' } }] },
        scopeLogs: [{ scope: { name: 'x' }, logRecords: [{ observedTimeUnixNano: '1733650000000000000', severityNumber: 9, body: { stringValue: 'hello' } }] }],
      }],
    });
    const log = parseLogMessage(line);
    assert.equal(log.format, 'otel');
    assert.equal(log.level, 'info');
    assert.equal(log.message, 'hello');
    assert.deepEqual(log.resource, { 'service.name': 'checkout' });
  });

  test('flattened OTEL (Python to_json shape) with snake_case keys and 0x ids', () => {
    const line = JSON.stringify({
      body: 'cache miss',
      severity_number: '<SeverityNumber.WARN: 13>',
      severity_text: null,
      attributes: { 'code.function': 'lookup' },
      timestamp: '2024-12-08T09:26:40.500000Z',
      trace_id: '0x5b8efff798038103d269b633813fc60c',
      span_id: '0x0000000000000000',
      trace_flags: 0,
      resource: { attributes: { 'service.name': 'api' }, schema_url: '' },
    });
    const log = parseLogMessage(line);
    assert.equal(log.format, 'otel');
    assert.equal(log.level, 'warn');
    assert.equal(log.message, 'cache miss');
    assert.equal(log.ts, '2024-12-08T09:26:40.500Z');
    assert.equal(log.traceId, '5b8efff798038103d269b633813fc60c');
    assert.equal(log.spanId, null);
    assert.deepEqual(log.attrs, { 'code.function': 'lookup' });
    assert.deepEqual(log.resource, { 'service.name': 'api' });
  });

  test('pino: numeric level, msg, epoch-ms time, nested err flattened', () => {
    const log = parseLogMessage('{"level":50,"time":1733650000000,"pid":7,"hostname":"h","msg":"boom","err":{"type":"Error","message":"x"},"trace_id":"abc"}');
    assert.equal(log.format, 'pino');
    assert.equal(log.level, 'error');
    assert.equal(log.message, 'boom');
    assert.equal(log.ts, '2024-12-08T09:26:40.000Z');
    assert.equal(log.traceId, 'abc');
    assert.deepEqual(log.attrs, { pid: 7, hostname: 'h', 'err.type': 'Error', 'err.message': 'x' });
  });

  test('bunyan: v, name, numeric level and ISO time', () => {
    const log = parseLogMessage('{"name":"svc","hostname":"h","pid":1,"level":30,"msg":"started","time":"2024-12-08T09:26:40.000Z","v":0}');
    assert.equal(log.format, 'bunyan');
    assert.equal(log.level, 'info');
    assert.equal(log.message, 'started');
    assert.deepEqual(log.attrs, { name: 'svc', hostname: 'h', pid: 1 });
  });

  test('winston: string level, message and timestamp', () => {
    const log = parseLogMessage('{"level":"warn","message":"slow query","timestamp":"2024-12-08 09:26:40","durationMs":1200}');
    assert.equal(log.format, 'winston');
    assert.equal(log.level, 'warn');
    assert.equal(log.message, 'slow query');
    assert.ok(log.ts?.startsWith('2024-12-08'));
    assert.deepEqual(log.attrs, { durationMs: 1200 });
  });

  test('generic json: severity + msg, unknown level stays null', () => {
    const generic = parseLogMessage('{"severity":"CRITICAL","msg":"disk full","ts":1733650000.5}');
    assert.equal(generic.format, 'json');
    assert.equal(generic.level, 'fatal');
    assert.equal(generic.message, 'disk full');
    assert.equal(generic.ts, '2024-12-08T09:26:40.500Z');
    assert.equal(parseLogMessage('{"level":"loud","msg":"?"}').level, null);
  });

  test('logfmt with quoted values', () => {
    const log = parseLogMessage('time=2024-12-08T09:26:40Z level=info msg="request done" path=/api status=200');
    assert.equal(log.format, 'logfmt');
    assert.equal(log.level, 'info');
    assert.equal(log.message, 'request done');
    assert.deepEqual(log.attrs, { path: '/api', status: '200' });
  });

  test('plain text keeps the line and sniffs a level word', () => {
    const log = parseLogMessage('2024-12-08 09:26:40 ERROR something broke: a=b');
    assert.equal(log.format, 'text');
    assert.equal(log.level, 'error');
    assert.equal(log.message, '2024-12-08 09:26:40 ERROR something broke: a=b');
    assert.equal(parseLogMessage('  VITE v8 ready in 2742 ms').level, null);
  });

  test('garbage and non-object JSON fall back to text', () => {
    for (const input of ['{not json}', '[1,2,3]', '"string"', '', '{"unterminated": ', 'key=', '\u0000\u0001']) {
      const log = parseLogMessage(input);
      assert.equal(log.format, 'text', input);
      assert.equal(log.message, input);
    }
  });

  test('structuredText exposes attrs and resource for search', () => {
    const log = parseLogMessage('{"level":30,"msg":"hi","user":{"id":"u-42"}}');
    assert.ok(structuredText(log).includes('user.id=u-42'));
  });
});
