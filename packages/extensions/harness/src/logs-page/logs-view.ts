import type { HostClient } from '@openchamber/sdk';
import { mountBadge, mountBanner, mountTabs } from '@openchamber/sdk/ui';

import type { Translate } from '../i18n/index.ts';
import { appendFollowLines } from '../shared/log-follow.ts';
import { exportLogs, fetchLogLines, fetchLogServices } from '../shared/logs-client.ts';
import { LOGS_DEFAULT_TAIL, type ComposeService, type LogLine } from '../shared/logs-protocol.ts';
import type { PreviewState } from '../shared/preview-protocol.ts';
import {
  CONTAINER_STATE_TONES,
  LEVEL_FILTER_OF,
  LOGS_ALL_TAB,
  LOGS_CLIENT_MAX_LINES,
  LOGS_CLIPBOARD_MAX_CHARS,
  LOGS_POLL_MS,
  LOGS_RENDER_MAX_ROWS,
  LOGS_SERVICES_REFRESH_EVERY,
  type LevelFilter,
} from './constants.ts';
import { mountHeader } from './header.ts';
import { mountLogList, type LogListOptions } from './log-list.ts';
import { mountToolbar } from './toolbar.ts';

export type LogsViewOptions = {
  onBack?: () => void;
  listChoices?: () => Promise<PreviewState[]>;
  onPick?: (worktree: string) => void;
};

const describe = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

const tabsOf = (services: readonly ComposeService[]): Array<{ id: string; label: string }> => {
  const seen = new Map<string, ComposeService[]>();
  for (const service of services) seen.set(service.service, [...(seen.get(service.service) ?? []), service]);
  return [...seen].map(([name, containers]) => {
    const states = [...new Set(containers.map((container) => container.state))].join('/');
    return { id: name, label: `${name} · ${states}` };
  });
};

export const mountLogsView = (root: Element, host: HostClient, t: Translate, options: LogsViewOptions = {}) => {
  const view = document.createElement('div');
  view.className = 'lv';
  root.append(view);

  let worktree: string | null = null;
  let preview: PreviewState | null = null;
  let branch: string | null = null;
  let services: ComposeService[] = [];
  let choices: PreviewState[] = [];
  let tab = LOGS_ALL_TAB;
  let search = '';
  let traceId: string | null = null;
  let levels = new Set<LevelFilter>();
  let structured = true;
  let follow = true;
  let away = false;
  let lines: LogLine[] = [];
  let cursor: string | null = null;
  let truncated = false;
  let problem: string | null = null;
  let generation = 0;
  let polling = false;
  let polls = 0;

  const header = mountHeader(view, host, t, {
    onRefresh: () => { void reload(); },
    onBack: options.onBack,
    onPick: options.onPick,
  });
  const tabsBox = document.createElement('div');
  tabsBox.className = 'lv-tabs';
  const statusBox = document.createElement('div');
  view.append(tabsBox);
  const toolbar = mountToolbar(view, t, { search, levels, structured, follow }, {
    onSearch: (value) => {
      search = value;
      void loadLines();
    },
    onLevels: (next) => {
      levels = next;
      syncToolbar();
      renderAll();
    },
    onStructured: (value) => {
      structured = value;
      syncToolbar();
      renderAll();
    },
    onFollow: (value) => {
      follow = value;
      syncToolbar();
      if (follow) jumpToLatest();
    },
    onDownload: download,
  });
  const filtersBox = document.createElement('div');
  filtersBox.className = 'lv-filters';
  view.append(filtersBox, statusBox);
  const list = mountLogList(view, t);
  const tabs = mountTabs(tabsBox, { items: [{ id: LOGS_ALL_TAB, label: t('logs.all') }], activeId: tab, onChange: (next) => selectTab(next) });

  const syncToolbar = (): void => toolbar.update({ search, levels, structured, follow });

  const visible = (line: LogLine): boolean => {
    if (traceId && line.structured?.traceId !== traceId) return false;
    if (levels.size === 0) return true;
    return levels.has(line.level ? LEVEL_FILTER_OF[line.level] : 'other');
  };

  const listOptions = (): LogListOptions => ({
    t,
    search: search || traceId || '',
    structured,
    showService: tab === LOGS_ALL_TAB,
    onTrace: (id) => setTrace(id),
    onCopy: (text) => { void host.writeClipboard(text.slice(0, LOGS_CLIPBOARD_MAX_CHARS)).catch(() => undefined); },
    onScrollAway: (isAway) => {
      if (away === isAway) return;
      away = isAway;
      list.showPaused(away && follow, jumpToLatest);
    },
  });

  const paintHeader = (): void => header.paint({ preview, branch, worktree, choices });

  const paintChrome = (): void => {
    paintHeader();
    tabs.update({ items: [{ id: LOGS_ALL_TAB, label: t('logs.all') }, ...tabsOf(services)], activeId: tab });
    filtersBox.replaceChildren();
    for (const service of services) {
      if (tab !== LOGS_ALL_TAB && service.service !== tab) continue;
      mountBadge(filtersBox, { label: `${service.container}: ${service.status || service.state}`, tone: CONTAINER_STATE_TONES[service.state] ?? 'neutral' });
    }
    if (traceId) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'lv-chip';
      chip.textContent = `${t('logs.traceFilter', { id: traceId })} ✕`;
      chip.title = t('logs.clearTrace');
      chip.addEventListener('click', () => setTrace(null));
      filtersBox.append(chip);
    }
    statusBox.replaceChildren();
    if (!worktree) mountBanner(statusBox, { tone: 'info', title: t('logs.noTarget') });
    else if (problem) mountBanner(statusBox, { tone: 'error', title: t('logs.failed', { error: problem }) });
    else if (services.length === 0 && preview) mountBanner(statusBox, { tone: 'info', title: t('logs.noContainers') });
  };

  const renderAll = (): void => {
    const shown = lines.filter(visible);
    const notes: string[] = [];
    if (truncated) notes.push(t('logs.truncated'));
    if (shown.length > LOGS_RENDER_MAX_ROWS) notes.push(t('logs.capped', { shown: String(LOGS_RENDER_MAX_ROWS), total: String(shown.length) }));
    list.render(shown, listOptions(), notes);
    paintChrome();
    if (!away) list.scrollToEnd();
  };

  const jumpToLatest = (): void => {
    away = false;
    list.showPaused(false, jumpToLatest);
    list.scrollToEnd();
    void poll();
  };

  const loadServices = async (): Promise<void> => {
    if (!worktree) return;
    try {
      const answer = await fetchLogServices(host, worktree);
      preview = answer.preview;
      branch = answer.branch;
      services = answer.services;
      problem = answer.error;
      if (tab !== LOGS_ALL_TAB && !services.some((service) => service.service === tab)) tab = LOGS_ALL_TAB;
    } catch (cause) {
      problem = describe(cause);
    }
    paintChrome();
  };

  const loadLines = async (): Promise<void> => {
    if (!worktree) return;
    const mine = ++generation;
    try {
      const answer = await fetchLogLines(host, {
        worktree,
        service: tab === LOGS_ALL_TAB ? undefined : tab,
        search: search || traceId || undefined,
        tail: LOGS_DEFAULT_TAIL,
      });
      if (mine !== generation) return;
      lines = answer.lines;
      cursor = answer.cursor;
      truncated = answer.truncated;
      problem = null;
    } catch (cause) {
      if (mine !== generation) return;
      problem = describe(cause);
    }
    away = false;
    list.showPaused(false, jumpToLatest);
    renderAll();
  };

  const poll = async (): Promise<void> => {
    if (!worktree || !follow || away || polling || document.hidden) return;
    polling = true;
    const mine = generation;
    try {
      polls += 1;
      if (polls % LOGS_SERVICES_REFRESH_EVERY === 0) void loadServices();
      const answer = await fetchLogLines(host, {
        worktree,
        service: tab === LOGS_ALL_TAB ? undefined : tab,
        search: search || traceId || undefined,
        since: cursor ?? undefined,
        tail: LOGS_DEFAULT_TAIL,
      });
      if (mine !== generation) return;
      const merged = appendFollowLines(lines, answer.lines, LOGS_CLIENT_MAX_LINES);
      lines = merged.lines;
      cursor = answer.cursor ?? cursor;
      const wasAtEnd = list.atEnd();
      list.append(merged.added.filter(visible), listOptions());
      if (wasAtEnd) list.scrollToEnd();
    } catch (cause) {
      problem = describe(cause);
      paintChrome();
    } finally {
      polling = false;
    }
  };

  async function download(): Promise<void> {
    if (!worktree) return;
    try {
      const answer = await exportLogs(host, { worktree, service: tab === LOGS_ALL_TAB ? undefined : tab, search: search || traceId || undefined });
      await host.toast({ kind: 'success', message: t('logs.downloaded', { lines: String(answer.lines), path: answer.path }), copy: { text: answer.path } });
    } catch (cause) {
      await host.toast({ kind: 'error', message: t('logs.failed', { error: describe(cause) }) });
    }
  }

  function selectTab(next: string): void {
    tab = next;
    tabs.update({ activeId: tab });
    void loadLines();
  }

  function setTrace(id: string | null): void {
    traceId = id;
    void loadLines();
  }

  const reload = async (): Promise<void> => {
    if (options.listChoices) choices = await options.listChoices().catch(() => choices);
    await Promise.all([loadServices(), loadLines()]);
    if (!worktree) renderAll();
  };

  const timer = setInterval(() => { void poll(); }, LOGS_POLL_MS);

  return {
    setWorktree: (next: string | null): void => {
      if (next === worktree && next) return;
      worktree = next;
      preview = null;
      branch = null;
      services = [];
      lines = [];
      cursor = null;
      tab = LOGS_ALL_TAB;
      traceId = null;
      problem = null;
      void reload();
    },
    refresh: reload,
    dispose: (): void => {
      clearInterval(timer);
      toolbar.dispose();
      view.remove();
    },
  };
};
