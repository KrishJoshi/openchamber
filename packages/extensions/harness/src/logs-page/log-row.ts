import type { Translate } from '../i18n/index.ts';
import type { LogAttrs } from '../shared/log-values.ts';
import type { LogLine } from '../shared/logs-protocol.ts';
import { LEVEL_TONES } from './constants.ts';
import { formatTime, highlighted, span } from './highlight.ts';

export type RowContext = {
  t: Translate;
  search: string;
  structured: boolean;
  showService: boolean;
  isExpanded: (line: LogLine) => boolean;
  onToggle: (line: LogLine) => void;
  onTrace: (traceId: string) => void;
  onCopy: (text: string) => void;
};

const chip = (label: string, onClick: () => void): HTMLButtonElement => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'lv-chip';
  button.textContent = label;
  button.title = label;
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    onClick();
  });
  return button;
};

const kvGrid = (title: string, values: LogAttrs, search: string): HTMLElement[] => {
  const entries = Object.entries(values);
  if (entries.length === 0) return [];
  const grid = document.createElement('div');
  grid.className = 'lv-kv';
  for (const [key, value] of entries) {
    grid.append(span('lv-kv-key', key), span('lv-kv-val', highlighted(value === null ? 'null' : String(value), search)));
  }
  return [span('lv-section', title), grid];
};

const renderDetail = (line: LogLine, context: RowContext): HTMLElement => {
  const { t } = context;
  const detail = document.createElement('div');
  detail.className = 'lv-detail';
  detail.addEventListener('click', (event) => event.stopPropagation());
  const actions = document.createElement('div');
  actions.className = 'lv-detail-actions';
  const structured = line.structured;
  if (structured?.traceId) {
    const traceId = structured.traceId;
    actions.append(chip(t('logs.trace', { id: traceId }), () => context.onTrace(traceId)));
  }
  if (structured?.spanId) actions.append(chip(t('logs.span', { id: structured.spanId }), () => context.onCopy(structured.spanId ?? '')));
  if (structured) actions.append(span('lv-note', t('logs.format', { format: structured.format })));
  if (structured?.ts) actions.append(span('lv-note', structured.ts));
  actions.append(chip(t('logs.copy'), () => context.onCopy(line.raw)));
  detail.append(actions);
  if (structured) {
    detail.append(...kvGrid(t('logs.attributes'), structured.attrs, context.search), ...kvGrid(t('logs.resource'), structured.resource, context.search));
  }
  if (structured || line.raw.length > 0) detail.append(span('lv-raw', highlighted(line.raw, context.search)));
  return detail;
};

const levelCell = (line: LogLine): HTMLSpanElement => {
  const cell = span('lv-level', line.level ?? '');
  if (line.level) cell.style.color = LEVEL_TONES[line.level];
  return cell;
};

const renderStructured = (line: LogLine, context: RowContext): HTMLElement => {
  const row = document.createElement('div');
  row.className = 'lv-row';
  row.dataset.expanded = String(context.isExpanded(line));
  const message = span('lv-msg', highlighted(line.structured?.message || line.raw, context.search));
  message.dataset.text = String(!line.structured);
  row.append(span('lv-time', formatTime(line.ts)), levelCell(line), span('lv-svc', line.service || line.container), message);
  row.title = line.ts;
  row.addEventListener('click', () => context.onToggle(line));
  if (context.isExpanded(line)) row.append(renderDetail(line, context));
  return row;
};

const renderRaw = (line: LogLine, context: RowContext): HTMLElement => {
  const row = document.createElement('div');
  row.className = 'lv-raw';
  if (line.level) row.style.color = LEVEL_TONES[line.level];
  if (context.showService && line.container) row.append(span('lv-raw-prefix', line.container));
  row.append(span('lv-raw-ts', `${line.ts} `), highlighted(line.raw, context.search));
  return row;
};

export const renderRow = (line: LogLine, context: RowContext): HTMLElement => (
  context.structured ? renderStructured(line, context) : renderRaw(line, context)
);
