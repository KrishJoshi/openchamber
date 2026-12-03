import { connectHost, type GuestBlockCall } from '@openchamber/sdk';
import { applyHostReady, mountBanner } from '@openchamber/sdk/ui';

import { createTranslator, type Translate } from '../i18n/index.ts';
import { renderKiriPreview } from './kiri-preview.ts';
import { renderSetupReport } from './setup-report.ts';

const host = connectHost();
const root = document.querySelector<HTMLElement>('#root');
if (!root) throw new Error('Harness blocks: missing #root');

let t: Translate = createTranslator('en');
let current: GuestBlockCall | null = null;

const render = (): void => {
  if (!current) return;
  const { name, args } = current;
  root.replaceChildren();
  if (name === 'KiriPreview') renderKiriPreview(root, args, host, t);
  else if (name === 'HarnessSetupReport') renderSetupReport(root, args, host, t);
  else mountBanner(root, { tone: 'warning', title: t('block.unknown', { name }) });
};

host.onReady((context) => {
  applyHostReady(context, document.documentElement);
  t = createTranslator(context.locale);
  render();
});

host.onBlock((block) => {
  current = block;
  render();
});

new ResizeObserver(() => { void host.setHeight(Math.ceil(root.getBoundingClientRect().height)); }).observe(root);
