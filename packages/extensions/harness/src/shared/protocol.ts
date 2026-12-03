import { z } from 'zod';

export const PING_PATH = '/ping';

export const pingResponseSchema = z.object({ ok: z.literal(true), version: z.string() });

export type PingResponse = z.infer<typeof pingResponseSchema>;
