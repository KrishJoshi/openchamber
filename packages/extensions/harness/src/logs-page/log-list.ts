import { mountButton } from '@openchamber/sdk/ui';

import type { Translate } from '../i18n/index.ts';
import type { LogLine } from '../shared/logs-protocol.ts';
import { LOGS_FOLLOW_THRESHOLD_PX, LOGS_RENDER_MAX_ROWS } from './constants.ts';
import { renderRow, type RowContext } from './log-row.ts';

export type LogListOptions = Omit<RowContext, 'isExpanded' | 'onToggle'> & {
  onScrollAway: (away: boolean) => void;
};

export type LogList = {
  render: (lines: readonly LogLine[], options: LogListOptions, notes: string[]) => void;
  append: (lines: readonly LogLine[], options: LogListOptions) => void;
  showPaused: (paused: boolean, onJump: () => void) => void;
  scrollToEnd: () => void;
  atEnd: () => boolean;
};

export const mountLogList = (parent: Element, t: Translate): LogList => {
  const list = document.createElement('div');
  list.className = 'lv-list';
  list.setAttribute('role', 'log');
  const notesBox = document.createElement('div');
  const rows = document.createElement('div');
  const paused = document.createElement('div');
  paused.className = 'lv-paused';
  paused.hidden = true;
  list.append(notesBox, rows, paused);
  parent.append(list);

  const expanded = new Set<LogLine>();
  let latest: LogListOptions | null = null;
  let current: readonly LogLine[] = [];

  const atEnd = (): boolean => list.scrollHeight - list.scrollTop - list.clientHeight <= LOGS_FOLLOW_THRESHOLD_PX;
  list.addEventListener('scroll', () => latest?.onScrollAway(!atEnd()), { passive: true });

  const contextFor = (options: LogListOptions): RowContext => ({
    ...options,
    isExpanded: (line) => expanded.has(line),
    onToggle: (line) => {
      if (expanded.has(line)) expanded.delete(line);
      else expanded.add(line);
      const index = current.indexOf(line);
      const node = index === -1 ? null : rows.children.item(index - (current.length - rows.children.length));
      if (node) node.replaceWith(renderRow(line, contextFor(options)));
    },
  });

  const render = (lines: readonly LogLine[], options: LogListOptions, notes: string[]): void => {
    latest = options;
    current = lines.slice(-LOGS_RENDER_MAX_ROWS);
    for (const line of expanded) if (!current.includes(line)) expanded.delete(line);
    notesBox.replaceChildren(...notes.map((note) => {
      const node = document.createElement('div');
      node.className = 'lv-note';
      node.textContent = note;
      return node;
    }));
    const context = contextFor(options);
    if (current.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'lv-empty';
      empty.textContent = t('logs.empty');
      rows.replaceChildren(empty);
      return;
    }
    rows.replaceChildren(...current.map((line) => renderRow(line, context)));
  };

  const append = (lines: readonly LogLine[], options: LogListOptions): void => {
    if (lines.length === 0) return;
    if (current.length === 0) rows.replaceChildren();
    latest = options;
    const context = contextFor(options);
    rows.append(...lines.map((line) => renderRow(line, context)));
    current = [...current, ...lines];
    const overflow = current.length - LOGS_RENDER_MAX_ROWS;
    if (overflow > 0) {
      for (let index = 0; index < overflow; index += 1) rows.firstElementChild?.remove();
      for (const line of current.slice(0, overflow)) expanded.delete(line);
      current = current.slice(overflow);
    }
  };

  const showPaused = (isPaused: boolean, onJump: () => void): void => {
    paused.hidden = !isPaused;
    paused.replaceChildren();
    if (isPaused) mountButton(paused, { label: `${t('logs.paused')} · ${t('logs.jumpLatest')}`, size: 'xs', variant: 'secondary', onClick: onJump });
  };

  return {
    render,
    append,
    showPaused,
    scrollToEnd: () => { list.scrollTop = list.scrollHeight; },
    atEnd,
  };
};
