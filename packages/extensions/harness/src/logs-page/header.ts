import type { HostClient } from '@openchamber/sdk';
import { mountBadge, mountButton, mountSelect } from '@openchamber/sdk/ui';

import type { Translate } from '../i18n/index.ts';
import { PREVIEW_STATUS_LABELS, PREVIEW_STATUS_TONES } from '../shared/preview-status.ts';
import type { PreviewState } from '../shared/preview-protocol.ts';

export type HeaderState = {
  preview: PreviewState | null;
  branch: string | null;
  worktree: string | null;
  choices: PreviewState[];
};

export type HeaderCallbacks = {
  onRefresh: () => void;
  onBack?: () => void;
  onPick?: (worktree: string) => void;
};

const basename = (value: string): string => value.split('/').filter(Boolean).pop() ?? value;

export const mountHeader = (parent: Element, host: HostClient, t: Translate, callbacks: HeaderCallbacks) => {
  const header = document.createElement('div');
  header.className = 'lv-header';
  parent.append(header);

  const paint = (state: HeaderState): void => {
    header.replaceChildren();
    if (callbacks.onBack) mountButton(header, { label: t('logs.back'), size: 'xs', variant: 'ghost', onClick: callbacks.onBack });
    const title = document.createElement('div');
    title.className = 'lv-title';
    const name = document.createElement('div');
    name.className = 'lv-name';
    name.textContent = state.worktree ? `${t('logs.title')} · ${basename(state.worktree)}` : t('logs.title');
    title.append(name);
    if (state.worktree) {
      const fullPath = document.createElement('div');
      fullPath.className = 'lv-path';
      fullPath.textContent = state.worktree;
      fullPath.title = state.worktree;
      title.append(fullPath);
    }
    header.append(title);
    const meta = document.createElement('div');
    meta.className = 'lv-meta';
    header.append(meta);
    if (state.branch) mountBadge(meta, { label: state.branch, tone: 'neutral' });
    if (state.preview) mountBadge(meta, { label: t(PREVIEW_STATUS_LABELS[state.preview.status]), tone: PREVIEW_STATUS_TONES[state.preview.status] });
    const url = state.preview?.url;
    if (url) {
      const link = document.createElement('button');
      link.type = 'button';
      link.className = 'lv-link';
      link.textContent = url;
      link.addEventListener('click', () => { void host.openUrl(url); });
      meta.append(link);
    }
    if (callbacks.onPick && state.choices.length > 0) {
      const onPick = callbacks.onPick;
      mountSelect(meta, {
        value: state.worktree ?? '',
        placeholder: t('logs.pickWorktree'),
        searchable: state.choices.length > 6,
        options: state.choices.map((choice) => ({ id: choice.worktree, label: basename(choice.worktree), hint: t(PREVIEW_STATUS_LABELS[choice.status]) })),
        onChange: (next) => onPick(next),
      });
    }
    mountButton(meta, { label: t('logs.refresh'), size: 'xs', variant: 'outline', onClick: callbacks.onRefresh });
  };

  return { paint };
};
