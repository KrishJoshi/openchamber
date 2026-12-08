import { connectHost } from '@openchamber/sdk';
import { applyHostReady, mountText } from '@openchamber/sdk/ui';

import { createTranslator } from '../i18n/index.ts';
import { createPanelLogs } from '../logs-page/panel-mount.ts';
import { mountServiceBadge } from '../shared/service-badge.ts';
import { SETUP_EVENT_TOPIC, setupEventSchema } from '../shared/setup-protocol.ts';
import { registerCommands } from './commands.ts';
import { mountSetupView } from './setup-view.ts';

const host = connectHost();
let directory: string | null = null;
registerCommands(host, () => directory);

const root = document.querySelector<HTMLElement>('#root');
if (!root) throw new Error('Harness panel: missing #root');

let view: ReturnType<typeof mountSetupView> | null = null;
let locale = 'en';
let background = false;
const logs = createPanelLogs(host, root, () => createTranslator(locale));

host.onReady((context) => {
  applyHostReady(context, document.documentElement);
  directory = context.directory;
  locale = context.locale;
  background = context.surface === 'background';
  if (view || background) {
    view?.setDirectory(directory);
    return;
  }
  const t = createTranslator(context.locale);
  mountText(root, { text: t('panel.title') });
  void mountServiceBadge(root, host, t).refresh();
  view = mountSetupView(root, host);
  view.setDirectory(directory);
});

host.onItem((item) => {
  if (!background) logs.handleItem(item);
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
