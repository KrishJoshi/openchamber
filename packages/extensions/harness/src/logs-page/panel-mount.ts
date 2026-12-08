import type { GuestItem, HostClient } from '@openchamber/sdk';

import type { Translate } from '../i18n/index.ts';
import { listPreviews } from '../shared/preview-client.ts';
import { mountLogsView } from './logs-view.ts';
import { LOGS_CSS } from './styles.ts';
import { logsWorktreeOf, writeLogsTarget } from '../shared/logs-target.ts';

export type PanelLogs = {
  handleItem: (item: GuestItem | null) => boolean;
};

export const createPanelLogs = (host: HostClient, panelRoot: HTMLElement, translate: () => Translate): PanelLogs => {
  let container: HTMLElement | null = null;
  let view: ReturnType<typeof mountLogsView> | null = null;

  const close = (): void => {
    view?.dispose();
    view = null;
    container?.remove();
    container = null;
    panelRoot.hidden = false;
  };

  const open = (worktree: string): void => {
    if (!container) {
      const style = document.createElement('style');
      style.textContent = LOGS_CSS;
      container = document.createElement('div');
      container.className = 'lv-host';
      container.append(style);
      panelRoot.after(container);
    }
    panelRoot.hidden = true;
    view ??= mountLogsView(container, host, translate(), {
      onBack: close,
      listChoices: () => listPreviews(host),
      onPick: (next) => {
        void writeLogsTarget(host, next).catch(() => undefined);
        view?.setWorktree(next);
      },
    });
    view.setWorktree(worktree);
  };

  return {
    handleItem: (item) => {
      const worktree = logsWorktreeOf(item);
      if (!worktree) return false;
      open(worktree);
      return true;
    },
  };
};
