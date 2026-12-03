import { connectHost } from '@openchamber/sdk';
import { applyHostReady, mountText } from '@openchamber/sdk/ui';

import { createTranslator } from '../i18n/index.ts';
import { mountServiceBadge } from '../shared/service-badge.ts';
import { SETUP_EVENT_TOPIC, setupEventSchema } from '../shared/setup-protocol.ts';
import { registerCommands } from './commands.ts';
import { mountSetupView } from './setup-view.ts';

const host = connectHost();
let directory: string | null = null;
registerCommands(host, () => directory);

const root = document.querySelector('#root');
if (!root) throw new Error('Harness panel: missing #root');

let view: ReturnType<typeof mountSetupView> | null = null;

host.onReady((context) => {
  applyHostReady(context, document.documentElement);
  directory = context.directory;
  if (view || context.surface === 'background') {
    view?.setDirectory(directory);
    return;
  }
  const t = createTranslator(context.locale);
  mountText(root, { text: t('panel.title') });
  void mountServiceBadge(root, host, t).refresh();
  view = mountSetupView(root, host);
  view.setDirectory(directory);
});

host.onDirectory((next) => {
  directory = next;
  view?.setDirectory(next);
});

host.onServiceEvent(({ topic, data }) => {
  if (topic !== SETUP_EVENT_TOPIC) return;
  const parsed = setupEventSchema.safeParse(data);
  if (parsed.success) view?.applyRecord(parsed.data.record);
});
