import http from 'node:http';

import { createServiceHost } from '@openchamber/sdk';

import { HEALTH_PATH, SERVICE_LOG_PREFIX } from './constants.ts';
import { startPreviews } from './preview/index.ts';
import { harnessDataDir, storedSetupService } from './stored-setup/instance.ts';
import { importCommittedSetups } from './stored-setup/startup-import.ts';
import { readBody } from './read-body.ts';
import { createRouter, sendJson, type Route } from './router.ts';
import { routes } from './routes/index.ts';
import { readPackageVersion } from './version.ts';

const port = Number(process.env.OPENCHAMBER_SERVICE_PORT);
const token = process.env.OPENCHAMBER_SERVICE_TOKEN ?? '';
if (!port || !token) {
  console.error(`${SERVICE_LOG_PREFIX} OPENCHAMBER_SERVICE_PORT and OPENCHAMBER_SERVICE_TOKEN are required`);
  process.exit(1);
}

const describe = (cause: unknown): string => (cause instanceof Error ? cause.stack ?? cause.message : String(cause));
process.on('unhandledRejection', (cause) => {
  console.error(`${SERVICE_LOG_PREFIX} unhandled rejection: ${describe(cause)}`);
});
process.on('uncaughtException', (cause) => {
  console.error(`${SERVICE_LOG_PREFIX} uncaught exception: ${describe(cause)}`);
});

const host = createServiceHost({ env: process.env });
const version = await readPackageVersion();
const router = createRouter(routes);
void startPreviews(host, process.env).catch((cause: unknown) => {
  console.error(`${SERVICE_LOG_PREFIX} previews failed to start: ${cause instanceof Error ? cause.message : String(cause)}`);
});
void importCommittedSetups(storedSetupService(host), harnessDataDir()).catch((cause: unknown) => {
  console.error(`${SERVICE_LOG_PREFIX} importing committed setups failed: ${describe(cause)}`);
}).then(() => storedSetupService(host).dropAllRepoDuplicates());

const dispatch = async (route: Route, req: http.IncomingMessage, res: http.ServerResponse, query: URLSearchParams) => {
  try {
    const result = await route.handle({ host, version, body: await readBody(req), query });
    sendJson(res, result.status, result.body);
  } catch (error) {
    console.error(`${SERVICE_LOG_PREFIX} ${route.method} ${route.path} failed: ${error instanceof Error ? error.message : String(error)}`);
    if (!res.headersSent) sendJson(res, 500, { error: 'failed' });
  }
};

const server = http.createServer((req, res) => {
  if (req.headers.authorization !== `Bearer ${token}`) {
    sendJson(res, 401, { error: 'unauthorized' });
    return;
  }
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  if (url.pathname === HEALTH_PATH) {
    sendJson(res, 200, { ok: true });
    return;
  }
  const route = router.match(req.method, url.pathname);
  if (!route) {
    sendJson(res, 404, { error: 'not-found' });
    return;
  }
  void dispatch(route, req, res, url.searchParams);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`${SERVICE_LOG_PREFIX} service v${version} listening on 127.0.0.1:${port}`);
});
