import type { GuestItem, HostClient } from '@openchamber/sdk';

import { z } from 'zod';

import type { Translate } from '../i18n/index.ts';
import { HARNESS_PANEL_SURFACE, HARNESS_PROVIDER_ID, LOGS_ITEM_VIEW, LOGS_TARGET_STORAGE_KEY } from './logs-constants.ts';
import type { PreviewState } from './preview-protocol.ts';

const targetSchema = z.object({ worktree: z.string().min(1) });
const itemDataSchema = z.object({ view: z.literal(LOGS_ITEM_VIEW), worktree: z.string().min(1) });

export const readLogsTarget = async (host: HostClient): Promise<string | null> => {
  const stored = await host.storage.get(LOGS_TARGET_STORAGE_KEY).catch(() => undefined);
  const parsed = targetSchema.safeParse(stored);
  return parsed.success ? parsed.data.worktree : null;
};

export const writeLogsTarget = (host: HostClient, worktree: string): Promise<void> => (
  host.storage.set(LOGS_TARGET_STORAGE_KEY, { worktree })
);

export const logsWorktreeOf = (item: GuestItem | null): string | null => {
  if (!item || !('providerId' in item) || item.providerId !== HARNESS_PROVIDER_ID) return null;
  const parsed = itemDataSchema.safeParse(item.data);
  return parsed.success ? parsed.data.worktree : null;
};

const pageOpens = (host: HostClient): boolean => {
  let opens = false;
  host.onReady((context) => { opens = context.features?.openPage === true; })();
  return opens;
};

const logsItemFor = (preview: PreviewState, t: Translate): GuestItem => ({
  providerId: HARNESS_PROVIDER_ID,
  id: `logs:${Date.now()}`,
  title: t('logs.title'),
  url: preview.url ?? preview.worktree,
  data: { view: LOGS_ITEM_VIEW, worktree: preview.worktree },
});

export const openLogsFor = async (host: HostClient, preview: PreviewState, t: Translate): Promise<void> => {
  try {
    await writeLogsTarget(host, preview.worktree);
    const item = logsItemFor(preview, t);
    const openedPage = pageOpens(host) && await host.openPage({ item }).then(() => true, () => false);
    if (!openedPage) await host.openSurface(HARNESS_PANEL_SURFACE, { item });
  } catch (cause) {
    await host.toast({ kind: 'error', message: t('logs.openFailed', { error: cause instanceof Error ? cause.message : String(cause) }) });
  }
};
