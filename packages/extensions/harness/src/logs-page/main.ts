import { connectHost } from '@openchamber/sdk';
import { applyHostReady } from '@openchamber/sdk/ui';

import { createTranslator } from '../i18n/index.ts';
import { listPreviews } from '../shared/preview-client.ts';
import { mountLogsView } from './logs-view.ts';
import { LOGS_CSS } from './styles.ts';
import { logsWorktreeOf, readLogsTarget, writeLogsTarget } from '../shared/logs-target.ts';

const host = connectHost();
const root = document.querySelector<HTMLElement>('#root');
if (!root) throw new Error('Harness logs: missing #root');

const style = document.createElement('style');
style.textContent = LOGS_CSS;
document.head.append(style);

let view: ReturnType<typeof mountLogsView> | null = null;
let handedWorktree: string | null = null;

host.onReady((context) => {
  applyHostReady(context, document.documentElement);
  if (view) return;
  const mounted = mountLogsView(root, host, createTranslator(context.locale), {
    listChoices: () => listPreviews(host),
    onPick: (worktree) => {
      void writeLogsTarget(host, worktree).catch(() => undefined);
      mounted.setWorktree(worktree);
    },
  });
  view = mounted;
  if (handedWorktree) mounted.setWorktree(handedWorktree);
  else void readLogsTarget(host).then((worktree) => { if (!handedWorktree) mounted.setWorktree(worktree); });
});

let handedItemId: string | null = null;

host.onItem((item) => {
  const worktree = logsWorktreeOf(item);
  if (!worktree || !item || !('id' in item) || item.id === handedItemId) return;
  handedItemId = item.id;
  handedWorktree = worktree;
  view?.setWorktree(worktree);
});
