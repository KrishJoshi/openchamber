import type { HostClient } from '@openchamber/sdk';
import { mountBadge, mountBanner, mountButton, mountText } from '@openchamber/sdk/ui';

import type { MessageKey } from '../i18n/messages/en.ts';
import type { Translate } from '../i18n/index.ts';
import { fetchPreviewLogs, findPreviewFor, postPreviewAction } from './preview-client.ts';
import { PREVIEW_EVENT_TOPIC, PREVIEW_STARTING_POLL_MS, type PreviewState, type PreviewStatus } from './preview-protocol.ts';

type Tone = 'neutral' | 'success' | 'info' | 'error';

const STATUS_TONES = {
  none: 'neutral',
  starting: 'info',
  running: 'success',
  stopped: 'neutral',
  error: 'error',
} as const satisfies Record<PreviewStatus, Tone>;

const STATUS_LABELS = {
  none: 'preview.status.none',
  starting: 'preview.status.starting',
  running: 'preview.status.running',
  stopped: 'preview.status.stopped',
  error: 'preview.status.error',
} as const satisfies Record<PreviewStatus, MessageKey>;

const LOG_TAIL_LINES = 200;
const LOGS_MAX_HEIGHT = '240px';

export type PreviewCardOptions = {
  directory: string | null;
  withActions: boolean;
  fallback: PreviewState | null;
};

export type PreviewCard = {
  setDirectory: (directory: string | null) => void;
  refresh: () => Promise<void>;
  dispose: () => void;
};

const createLogsView = (): HTMLPreElement => {
  const pre = document.createElement('pre');
  Object.assign(pre.style, {
    maxHeight: LOGS_MAX_HEIGHT,
    overflow: 'auto',
    whiteSpace: 'pre-wrap',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    fontSize: '11px',
    margin: '6px 0 0',
  });
  pre.hidden = true;
  return pre;
};

export const mountPreviewCard = (parent: Element, host: HostClient, t: Translate, options: PreviewCardOptions): PreviewCard => {
  const body = document.createElement('div');
  const logsView = createLogsView();
  parent.append(body, logsView);

  let directory = options.directory;
  let current: PreviewState | null = options.fallback;
  let failure: string | null = null;
  let busy = false;
  let pollTimer: ReturnType<typeof setTimeout> | null = null;

  const loadLogs = async (): Promise<void> => {
    if (!current) return;
    try {
      const logs = await fetchPreviewLogs(host, current.worktree, LOG_TAIL_LINES);
      logsView.textContent = logs.trim() || t('preview.logs.empty');
    } catch (cause) {
      logsView.textContent = t('preview.requestFailed', { error: cause instanceof Error ? cause.message : String(cause) });
    }
  };

  const runAction = async (action: 'ensure' | 'stop' | 'restart'): Promise<void> => {
    const target = action === 'ensure' ? current?.worktree ?? directory : current?.worktree;
    if (!target) return;
    busy = true;
    failure = null;
    paint();
    try {
      await postPreviewAction(host, action, target);
    } catch (cause) {
      failure = cause instanceof Error ? cause.message : String(cause);
    }
    busy = false;
    await refresh();
  };

  const paint = (): void => {
    body.replaceChildren();
    if (!directory && !current) {
      mountText(body, { text: t('preview.noDirectory') });
      return;
    }
    const status = current?.status ?? 'none';
    mountBadge(body, { label: t(STATUS_LABELS[status]), tone: STATUS_TONES[status] });
    if (current?.url) {
      mountText(body, { text: `${t('preview.url')}: [${current.url}](${current.url})`, onOpenUrl: (url) => { void host.openUrl(url); } });
    } else if (!current) {
      mountText(body, { text: t('preview.none') });
    }
    if (current?.error) mountBanner(body, { tone: 'error', title: t('preview.status.error'), body: current.error });
    if (failure) mountBanner(body, { tone: 'error', title: t('preview.requestFailed', { error: failure }) });
    const actions = document.createElement('div');
    Object.assign(actions.style, { display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '6px' });
    body.append(actions);
    if (options.withActions) {
      const stoppable = status === 'running' || status === 'starting';
      if (!stoppable) mountButton(actions, { label: t('preview.start'), size: 'xs', loading: busy, disabled: busy, onClick: () => { void runAction('ensure'); } });
      if (current && status !== 'starting') mountButton(actions, { label: t('preview.restart'), size: 'xs', variant: 'outline', disabled: busy, onClick: () => { void runAction('restart'); } });
      if (stoppable) mountButton(actions, { label: t('preview.stop'), size: 'xs', variant: 'ghost', disabled: busy, onClick: () => { void runAction('stop'); } });
    }
    if (current) {
      mountButton(actions, {
        label: logsView.hidden ? t('preview.logs.show') : t('preview.logs.hide'),
        size: 'xs',
        variant: 'ghost',
        onClick: () => {
          logsView.hidden = !logsView.hidden;
          paint();
          if (!logsView.hidden) void loadLogs();
        },
      });
    }
  };

  const schedulePoll = (): void => {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = current?.status === 'starting' ? setTimeout(() => { void refresh(); }, PREVIEW_STARTING_POLL_MS) : null;
  };

  const refresh = async (): Promise<void> => {
    const target = directory ?? current?.worktree ?? null;
    if (target) {
      try {
        current = (await findPreviewFor(host, target)) ?? (directory ? null : current);
      } catch (cause) {
        failure = cause instanceof Error ? cause.message : String(cause);
      }
    }
    paint();
    schedulePoll();
    if (!logsView.hidden) await loadLogs();
  };

  const unsubscribe = host.onServiceEvent(({ topic }) => {
    if (topic === PREVIEW_EVENT_TOPIC) void refresh();
  });

  paint();

  return {
    setDirectory: (next) => {
      directory = next;
      current = null;
      logsView.hidden = true;
      void refresh();
    },
    refresh,
    dispose: () => {
      if (pollTimer) clearTimeout(pollTimer);
      pollTimer = null;
      unsubscribe();
      body.remove();
      logsView.remove();
    },
  };
};
