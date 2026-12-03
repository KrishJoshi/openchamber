import { connectHost } from '@openchamber/sdk';
import { applyHostReady, mountText } from '@openchamber/sdk/ui';

import { createTranslator } from '../i18n/index.ts';
import { mountServiceBadge } from '../shared/service-badge.ts';
import { registerCommands } from './commands.ts';

const host = connectHost();
registerCommands(host);

const root = document.querySelector('#root');
if (!root) throw new Error('Harness panel: missing #root');

const log = document.createElement('div');

let mounted = false;
host.onReady((context) => {
  applyHostReady(context, document.documentElement);
  if (mounted || context.surface === 'background') return;
  mounted = true;
  const t = createTranslator(context.locale);
  mountText(root, { text: t('panel.title') });
  void mountServiceBadge(root, host, t).refresh();
  root.append(log);
});

host.onServiceEvent(({ topic, data }) => {
  const line = document.createElement('div');
  line.textContent = `${topic}: ${JSON.stringify(data)}`;
  log.prepend(line);
});
