import type { HostClient } from '@openchamber/sdk';
import { mountBadge, mountButton } from '@openchamber/sdk/ui';

import type { Translate } from '../i18n/index.ts';
import { pingService } from './service-client.ts';

export const mountServiceBadge = (parent: Element, host: HostClient, t: Translate) => {
  const badge = mountBadge(parent, { label: t('service.checking'), tone: 'neutral' });
  const refresh = async (): Promise<void> => {
    badge.update({ label: t('service.checking'), tone: 'neutral' });
    try {
      const { version } = await pingService(host);
      badge.update({ label: t('service.ready', { version }), tone: 'success' });
    } catch {
      badge.update({ label: t('service.failed'), tone: 'error' });
    }
  };
  mountButton(parent, { label: t('service.retry'), variant: 'ghost', size: 'xs', onClick: () => { void refresh(); } });
  return { refresh };
};
