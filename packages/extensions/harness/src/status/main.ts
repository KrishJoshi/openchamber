import { connectHost } from '@openchamber/sdk';
import { applyHostReady, mountText } from '@openchamber/sdk/ui';

import { createTranslator } from '../i18n/index.ts';
import { mountServiceBadge } from '../shared/service-badge.ts';

const host = connectHost();
const root = document.querySelector<HTMLElement>('#root');
if (!root) throw new Error('Harness status: missing #root');

let mounted = false;
host.onReady((context) => {
  applyHostReady(context, document.documentElement);
  if (mounted) return;
  mounted = true;
  const t = createTranslator(context.locale);
  void mountServiceBadge(root, host, t).refresh();
  mountText(root, { text: t('status.placeholder') });
});

new ResizeObserver(() => { void host.setHeight(Math.ceil(root.getBoundingClientRect().height)); }).observe(root);
