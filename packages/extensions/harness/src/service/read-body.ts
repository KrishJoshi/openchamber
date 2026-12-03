import type http from 'node:http';

import { BODY_MAX_BYTES } from './constants.ts';

export const readBody = (req: http.IncomingMessage): Promise<string> => new Promise((resolve, reject) => {
  let body = '';
  req.setEncoding('utf8');
  req.on('data', (chunk: string) => {
    body += chunk;
    if (Buffer.byteLength(body) > BODY_MAX_BYTES) req.destroy(new Error('Request body too large'));
  });
  req.on('end', () => resolve(body));
  req.on('error', reject);
});
