import { mountButton, mountSearchField, mountSwitch, type ButtonHandle } from '@openchamber/sdk/ui';

import type { Translate } from '../i18n/index.ts';
import { LEVEL_FILTERS, LOGS_SEARCH_DEBOUNCE_MS, type LevelFilter } from './constants.ts';

export type ToolbarState = {
  search: string;
  levels: ReadonlySet<LevelFilter>;
  structured: boolean;
  follow: boolean;
};

export type ToolbarCallbacks = {
  onSearch: (value: string) => void;
  onLevels: (levels: Set<LevelFilter>) => void;
  onStructured: (value: boolean) => void;
  onFollow: (value: boolean) => void;
  onDownload: () => Promise<void>;
};

export const mountToolbar = (parent: Element, t: Translate, initial: ToolbarState, callbacks: ToolbarCallbacks) => {
  const bar = document.createElement('div');
  bar.className = 'lv-toolbar';
  parent.append(bar);
  let state = initial;
  let debounce: ReturnType<typeof setTimeout> | null = null;
  let sentSearch = initial.search;

  const searchBox = document.createElement('div');
  searchBox.className = 'lv-search';
  bar.append(searchBox);
  const search = mountSearchField(searchBox, {
    value: state.search,
    placeholder: t('logs.search'),
    onChange: (value) => {
      search.update({ value });
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => {
        sentSearch = value;
        callbacks.onSearch(value);
      }, LOGS_SEARCH_DEBOUNCE_MS);
    },
  });

  const chips = document.createElement('div');
  chips.className = 'lv-chips';
  bar.append(chips);
  const chipHandles = new Map<LevelFilter, ButtonHandle>();
  for (const level of LEVEL_FILTERS) {
    chipHandles.set(level, mountButton(chips, {
      label: t(`logs.level.${level}`),
      size: 'xs',
      variant: state.levels.has(level) ? 'secondary' : 'ghost',
      onClick: () => {
        const next = new Set(state.levels);
        if (next.has(level)) next.delete(level);
        else next.add(level);
        callbacks.onLevels(next);
      },
    }));
  }

  const switches = document.createElement('div');
  switches.className = 'lv-switches';
  bar.append(switches);
  const structured = mountSwitch(switches, { label: t('logs.structured'), checked: state.structured, onChange: (value) => callbacks.onStructured(value) });
  const follow = mountSwitch(switches, { label: t('logs.follow'), checked: state.follow, onChange: (value) => callbacks.onFollow(value) });
  const download = mountButton(switches, {
    label: t('logs.download'),
    size: 'xs',
    variant: 'outline',
    onClick: () => {
      download.update({ loading: true, disabled: true });
      void callbacks.onDownload().finally(() => download.update({ loading: false, disabled: false }));
    },
  });

  return {
    update: (next: ToolbarState): void => {
      state = next;
      if (next.search !== sentSearch) {
        sentSearch = next.search;
        search.update({ value: next.search });
      }
      for (const [level, handle] of chipHandles) handle.update({ variant: next.levels.has(level) ? 'secondary' : 'ghost' });
      structured.update({ checked: next.structured });
      follow.update({ checked: next.follow });
    },
    dispose: (): void => {
      if (debounce) clearTimeout(debounce);
    },
  };
};
