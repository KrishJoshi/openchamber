import { connectHost } from '@openchamber/sdk';
import { applyHostReady } from '@openchamber/sdk/ui';

import { createTranslator } from '../i18n/index.ts';
import { mountPreviewCard, type PreviewCard } from '../shared/preview-card.ts';

const host = connectHost();
const root = document.querySelector<HTMLElement>('#root');
if (!root) throw new Error('Harness status: missing #root');

let card: PreviewCard | null = null;
let directory: string | null = null;

host.onReady((context) => {
  applyHostReady(context, document.documentElement);
  if (card) return;
  card = mountPreviewCard(root, host, createTranslator(context.locale), { directory, withActions: true, fallback: null });
  void card.refresh();
});

host.onDirectory((next) => {
  directory = next;
  card?.setDirectory(next);
});

new ResizeObserver(() => { void host.setHeight(Math.ceil(root.getBoundingClientRect().height)); }).observe(root);
