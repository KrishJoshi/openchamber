import type { HostClient } from '@openchamber/sdk';
import { mountBadge, mountButton, mountText } from '@openchamber/sdk/ui';

import type { Translate } from '../i18n/index.ts';

export const renderKiriPreview = (root: Element, args: Record<string, string>, host: HostClient, t: Translate): void => {
  mountText(root, { text: t('block.preview.title') });
  if (args.status) mountBadge(root, { label: `${t('block.preview.status')}: ${args.status}`, tone: 'neutral' });
  if (args.worktree) mountText(root, { text: `${t('block.preview.worktree')}: ${args.worktree}` });
  const url = args.url;
  if (url) mountButton(root, { label: t('block.preview.open'), variant: 'outline', size: 'sm', onClick: () => { void host.openUrl(url); } });
};
