import type http from 'node:http';

import type { JsonValue, ServiceHost } from '@openchamber/sdk';

export type RouteContext = {
  host: ServiceHost;
  version: string;
  body: string;
  query: URLSearchParams;
};

export type RouteResult = { status: number; body: JsonValue };

export type Route = {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  handle: (context: RouteContext) => Promise<RouteResult> | RouteResult;
};

export const createRouter = (routes: readonly Route[]) => {
  const table = new Map(routes.map((route) => [`${route.method} ${route.path}`, route]));
  return { match: (method: string | undefined, path: string) => table.get(`${method ?? 'GET'} ${path}`) };
};

export const sendJson = (res: http.ServerResponse, status: number, body: JsonValue): void => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};
