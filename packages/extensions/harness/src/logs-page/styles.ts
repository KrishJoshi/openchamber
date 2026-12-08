export const LOGS_CSS = `
html, body { height: 100%; margin: 0; }
.lv-host { height: 100vh; }
#root[hidden] { display: none; }
#root:has(> .lv) { height: 100%; }
body { background: var(--oc-bg); color: var(--oc-fg); font-family: var(--oc-font, inherit); }
.lv { box-sizing: border-box; display: flex; flex-direction: column; height: 100%; min-height: 0; gap: 8px; padding: 10px 12px; }
.lv-header { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
.lv-title { display: flex; flex-direction: column; min-width: 0; flex: 1 1 220px; }
.lv-name { font-weight: 600; font-size: 0.95rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lv-path { color: var(--oc-muted); font-size: 0.75rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; direction: rtl; text-align: start; }
.lv-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.lv-link { background: none; border: 0; padding: 0; color: var(--oc-primary-text, var(--oc-primary)); cursor: pointer; font: inherit; font-size: 0.8125rem; text-decoration: underline; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lv-tabs { overflow-x: auto; scrollbar-width: thin; flex: 0 0 auto; }
.lv-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
.lv-search { flex: 1 1 200px; min-width: 160px; }
.lv-chips, .lv-switches { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; }
.lv-chips { gap: 4px; }
.lv-switches > *, .lv-switches .oc-sdk-check { width: auto; flex: 0 0 auto; margin: 0; }
.lv-filters { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; font-size: 0.75rem; color: var(--oc-muted); }
.lv-note { font-size: 0.75rem; color: var(--oc-muted); padding: 2px 0; }
.lv-list { flex: 1 1 auto; min-height: 120px; overflow: auto; border: 1px solid var(--oc-border); border-radius: var(--oc-radius, 6px); background: var(--oc-elevated, var(--oc-bg)); font-size: 12px; position: relative; }
.lv-row { display: grid; grid-template-columns: max-content 52px minmax(48px, max-content) minmax(0, 1fr); gap: 8px; padding: 2px 8px; align-items: baseline; border-bottom: 1px solid color-mix(in srgb, var(--oc-border) 45%, transparent); cursor: pointer; }
.lv-row:hover { background: var(--oc-hover); }
.lv-row[data-expanded="true"] { background: var(--oc-selection); color: var(--oc-selection-fg, inherit); }
.lv-time, .lv-svc { color: var(--oc-muted); font-family: var(--oc-mono, monospace); white-space: nowrap; }
.lv-svc { overflow: hidden; text-overflow: ellipsis; max-width: 14ch; }
.lv-level { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.03em; }
.lv-msg { min-width: 0; white-space: pre-wrap; word-break: break-word; }
.lv-msg[data-text="true"], .lv-raw { font-family: var(--oc-mono, monospace); }
.lv-raw { padding: 1px 8px; white-space: pre-wrap; word-break: break-word; }
.lv-list .lv-note { padding: 4px 8px; }
.lv-raw-ts { color: var(--oc-muted); }
.lv-raw-prefix { color: var(--oc-muted); margin-inline-end: 6px; }
.lv-detail { grid-column: 1 / -1; display: flex; flex-direction: column; gap: 6px; padding: 6px 0 8px; cursor: default; }
.lv-section { font-size: 11px; font-weight: 600; color: var(--oc-muted); text-transform: uppercase; }
.lv-kv { display: grid; grid-template-columns: minmax(80px, max-content) minmax(0, 1fr); gap: 2px 12px; font-family: var(--oc-mono, monospace); }
.lv-kv-key { color: var(--oc-muted); word-break: break-all; }
.lv-kv-val { white-space: pre-wrap; word-break: break-word; }
.lv-chip { display: inline-flex; align-items: center; gap: 4px; border: 1px solid var(--oc-border); border-radius: 999px; padding: 1px 8px; background: var(--oc-muted-surface, transparent); color: inherit; font: inherit; font-family: var(--oc-mono, monospace); font-size: 11px; cursor: pointer; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
.lv-chip:hover { background: var(--oc-hover); }
.lv-detail-actions { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.lv-mark { background: color-mix(in srgb, var(--oc-warning) 40%, transparent); color: inherit; border-radius: 2px; }
.lv-paused { position: sticky; bottom: 6px; display: flex; justify-content: center; pointer-events: none; }
.lv-paused > * { pointer-events: auto; }
.lv-empty { padding: 24px 12px; text-align: center; color: var(--oc-muted); }
@media (max-width: 560px) {
  .lv { padding: 8px; }
  .lv-row { grid-template-columns: max-content 44px minmax(0, 1fr); }
  .lv-row .lv-msg { grid-column: 1 / -1; }
  .lv-svc { max-width: none; }
}
`;
