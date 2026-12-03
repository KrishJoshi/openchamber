import type { HostClient } from '@openchamber/sdk';
import { mountText } from '@openchamber/sdk/ui';

import { z } from 'zod';

import type { Translate } from '../i18n/index.ts';
import { mountPreviewCard, type PreviewCard } from '../shared/preview-card.ts';
import { PREVIEW_STATUSES, type PreviewState } from '../shared/preview-protocol.ts';

const blockStatusSchema = z.enum(PREVIEW_STATUSES).catch('none');

let mounted: PreviewCard | null = null;

const fallbackFrom = (args: Record<string, string>): PreviewState | null => {
  const worktree = args.worktree?.trim();
  if (!worktree) return null;
  return {
    worktree,
    projectRoot: '',
    key: '',
    status: blockStatusSchema.parse(args.status?.trim()),
    url: args.url?.trim() || null,
    error: null,
    updatedAt: 0,
  };
};

export const renderKiriPreview = (root: Element, args: Record<string, string>, host: HostClient, t: Translate): void => {
  mounted?.dispose();
  mountText(root, { text: t('block.preview.title') });
  const fallback = fallbackFrom(args);
  if (fallback) mountText(root, { text: `${t('block.preview.worktree')}: ${fallback.worktree}` });
  mounted = mountPreviewCard(root, host, t, { directory: null, withActions: false, fallback });
  if (fallback) void mounted.refresh();
};
