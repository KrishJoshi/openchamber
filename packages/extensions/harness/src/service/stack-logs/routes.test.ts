import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { JsonValue } from '@openchamber/sdk';

import { LOGS_PATHS, logExportResponseSchema, logLinesResponseSchema, logServicesResponseSchema } from '../../shared/logs-protocol.ts';
import type { PreviewStackTarget } from '../preview/contract.ts';
import type { ExecFn, ExecOptions, ExecOutput } from '../preview/exec.ts';
import type { Route } from '../router.ts';
import { createLogsRoutes } from './routes.ts';

const WORKTREE = '/nonexistent/harness-logs-test/wt';
const PROJECT = 'harness-abc123';
const COMPOSE = ['compose', '-p', PROJECT, '-f', `${WORKTREE}/.harness/compose.yaml`, '--project-directory', WORKTREE];

const STACK: PreviewStackTarget = {
  state: { worktree: WORKTREE, projectRoot: '/nonexistent/root', key: 'abc123', status: 'running', url: 'http://app.harness-abc123.kiri.local', error: null, updatedAt: 1 },
  projectName: PROJECT,
  kiriBin: '/bin/kiri',
  composeArgs: COMPOSE,
  cwd: WORKTREE,
  env: { HARNESS_ASK_KEY: 'abc123' },
};

const LOGS = [
  'api-1  | 2026-12-08T09:00:02.000000000Z {"level":30,"time":1733650000000,"msg":"listening","port":3000}',
  'app-1  | 2026-12-08T09:00:01.000000000Z   VITE ready in 120 ms',
  'db-1   | 2026-12-08T09:00:00.000000000Z LOG:  database system is ready',
  'api-1  | 2026-12-08T09:00:03.000000000Z {"severityText":"ERROR","body":"payment failed","attributes":{"order.id":"ord-77"},"traceId":"t1"}',
  'app-1  | 2026-12-08T09:00:03.000000000Z \u001b[32mGET /\u001b[0m 200',
].join('\n');

type Call = { bin: string; args: string[]; options?: ExecOptions };

const fixture = (respond: (call: Call) => ExecOutput) => {
  const calls: Call[] = [];
  const writes: Array<{ filePath: string; content: string }> = [];
  const exec: ExecFn = async (bin, args, options) => {
    const call = { bin, args, options };
    calls.push(call);
    return respond(call);
  };
  const routes = createLogsRoutes({
    resolve: async (worktree) => (worktree === WORKTREE ? STACK : null),
    exec,
    exportDir: () => '/tmp/exports',
    writeExport: async (filePath, content) => { writes.push({ filePath, content }); },
    now: () => new Date('2026-12-08T10:00:00.000Z'),
  });
  const call = async (method: Route['method'], path: string, query: Record<string, string>, body = '') => {
    const route = routes.find((candidate) => candidate.method === method && candidate.path === path);
    if (!route) throw new Error(`no route ${method} ${path}`);
    return route.handle({ host: undefined as never, version: 'test', body, query: new URLSearchParams(query) });
  };
  return { calls, writes, call };
};

const ok = (stdout: string): ExecOutput => ({ exitCode: 0, stdout, stderr: '' });
const logsOnly = (call: Call): ExecOutput => (call.args.includes('logs') ? ok(LOGS) : ok(''));
const linesOf = (body: JsonValue) => logLinesResponseSchema.parse(body);

describe('GET /logs/lines', () => {
  test('runs kiri compose logs with timestamps on the stack target and sorts across containers', async () => {
    const { calls, call } = fixture(logsOnly);
    const result = await call('GET', LOGS_PATHS.lines, { worktree: WORKTREE });
    assert.equal(result.status, 200);
    assert.deepEqual(calls[0]?.args, [...COMPOSE, 'logs', '--no-color', '--timestamps', '--tail', '500']);
    assert.deepEqual(calls[0]?.options?.env, STACK.env);
    const body = linesOf(result.body);
    assert.deepEqual(body.lines.map((line) => line.service), ['db', 'app', 'api', 'api', 'app']);
    assert.equal(body.cursor, '2026-12-08T09:00:03.000000000Z');
    assert.equal(body.truncated, false);
  });

  test('keeps per-container prefix, strips ANSI, and attaches structured records', async () => {
    const { call } = fixture(logsOnly);
    const body = linesOf((await call('GET', LOGS_PATHS.lines, { worktree: WORKTREE })).body);
    const [db, app, pino, otel, ansi] = body.lines;
    assert.equal(db?.container, 'db-1');
    assert.equal(db?.structured, null);
    assert.equal(app?.raw, '  VITE ready in 120 ms');
    assert.equal(pino?.structured?.format, 'pino');
    assert.equal(pino?.level, 'info');
    assert.equal(otel?.structured?.format, 'otel');
    assert.equal(otel?.structured?.traceId, 't1');
    assert.equal(ansi?.raw, 'GET / 200');
  });

  test('passes service, since and a clamped tail through to kiri', async () => {
    const { calls, call } = fixture(logsOnly);
    await call('GET', LOGS_PATHS.lines, { worktree: WORKTREE, service: 'api', since: '2026-12-08T09:00:02.000000000Z', tail: '99999' });
    assert.deepEqual(calls[0]?.args.slice(COMPOSE.length), ['logs', '--no-color', '--timestamps', '--since', '2026-12-08T09:00:02.000000000Z', '--tail', '2000', 'api']);
  });

  test('drops lines older than the since cursor', async () => {
    const { call } = fixture(logsOnly);
    const body = linesOf((await call('GET', LOGS_PATHS.lines, { worktree: WORKTREE, since: '2026-12-08T09:00:02.000000000Z' })).body);
    assert.deepEqual(body.lines.map((line) => line.ts), ['2026-12-08T09:00:02.000000000Z', '2026-12-08T09:00:03.000000000Z', '2026-12-08T09:00:03.000000000Z']);
  });

  test('search is case-insensitive, scans a wider tail and matches inside structured attributes', async () => {
    const { calls, call } = fixture(logsOnly);
    const byText = linesOf((await call('GET', LOGS_PATHS.lines, { worktree: WORKTREE, search: 'vite' })).body);
    assert.deepEqual(byText.lines.map((line) => line.container), ['app-1']);
    assert.equal(byText.scanned, 5);
    assert.ok(calls[0]?.args.includes('10000'));
    const byAttr = linesOf((await call('GET', LOGS_PATHS.lines, { worktree: WORKTREE, search: 'ORD-77' })).body);
    assert.deepEqual(byAttr.lines.map((line) => line.structured?.message), ['payment failed']);
  });

  test('bounds the response to the requested tail and reports truncation', async () => {
    const many = Array.from({ length: 30 }, (_, index) => `app-1  | 2026-12-08T09:00:${String(index).padStart(2, '0')}.000000000Z line ${index}`).join('\n');
    const { call } = fixture(() => ok(many));
    const body = linesOf((await call('GET', LOGS_PATHS.lines, { worktree: WORKTREE, tail: '10', search: 'line' })).body);
    assert.equal(body.lines.length, 10);
    assert.equal(body.lines[0]?.raw, 'line 20');
    assert.equal(body.truncated, true);
  });

  test('rejects injection-shaped service names and unknown worktrees', async () => {
    const { calls, call } = fixture(logsOnly);
    assert.equal((await call('GET', LOGS_PATHS.lines, { worktree: WORKTREE, service: '--follow' })).status, 400);
    assert.equal((await call('GET', LOGS_PATHS.lines, { worktree: WORKTREE, since: 'yesterday' })).status, 400);
    assert.equal((await call('GET', LOGS_PATHS.lines, { worktree: '/nonexistent/other' })).status, 404);
    assert.equal(calls.length, 0);
  });

  test('a failing kiri with no output is an error, not an empty success', async () => {
    const { call } = fixture(() => ({ exitCode: 1, stdout: '', stderr: 'no such project' }));
    const result = await call('GET', LOGS_PATHS.lines, { worktree: WORKTREE });
    assert.equal(result.status, 502);
  });
});

describe('GET /logs/services', () => {
  test('lists containers from NDJSON ps output with state', async () => {
    const ps = [
      JSON.stringify({ Service: 'db', Name: `${PROJECT}-db-1`, State: 'running', Status: 'Up 2 minutes (healthy)', Health: 'healthy', ExitCode: 0 }),
      JSON.stringify({ Service: 'app', Name: `${PROJECT}-app-1`, State: 'exited', Status: 'Exited (1)', Health: '', ExitCode: 1 }),
    ].join('\n');
    const { calls, call } = fixture((c) => (c.args.includes('ps') ? ok(ps) : ok('')));
    const result = await call('GET', LOGS_PATHS.services, { worktree: WORKTREE });
    assert.equal(result.status, 200);
    assert.deepEqual(calls[0]?.args.slice(COMPOSE.length), ['ps', '-a', '--format', 'json']);
    const body = logServicesResponseSchema.parse(result.body);
    assert.deepEqual(body.services.map((s) => [s.service, s.state, s.exitCode]), [['app', 'exited', 1], ['db', 'running', 0]]);
    assert.equal(body.preview.url, STACK.state.url);
    assert.equal(body.error, null);
  });

  test('accepts the legacy JSON array form and surfaces ps failures', async () => {
    const array = JSON.stringify([{ Service: 'app', Name: 'x-app-1', State: 'running', Status: 'Up', Health: '', ExitCode: 0 }]);
    const arrayBody = logServicesResponseSchema.parse((await fixture(() => ok(array)).call('GET', LOGS_PATHS.services, { worktree: WORKTREE })).body);
    assert.deepEqual(arrayBody.services.map((s) => s.service), ['app']);
    const failed = logServicesResponseSchema.parse((await fixture(() => ({ exitCode: 1, stdout: '', stderr: 'engine down' })).call('GET', LOGS_PATHS.services, { worktree: WORKTREE })).body);
    assert.deepEqual(failed.services, []);
    assert.match(failed.error ?? '', /engine down/);
  });
});

describe('POST /logs/export', () => {
  test('writes filtered lines to the export directory', async () => {
    const { writes, call } = fixture(logsOnly);
    const result = await call('POST', LOGS_PATHS.export, {}, JSON.stringify({ worktree: WORKTREE, service: 'api', search: 'payment' }));
    const body = logExportResponseSchema.parse(result.body);
    assert.equal(body.lines, 1);
    assert.equal(body.path, '/tmp/exports/harness-logs-harness-abc123-api-2026-12-08T10-00-00-000Z.log');
    assert.match(writes[0]?.content ?? '', /^2026-12-08T09:00:03.000000000Z api-1 \{"severityText"/);
  });
});
