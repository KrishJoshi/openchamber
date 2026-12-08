import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { useUIStore } from '@/stores/useUIStore';

import { openGuestPage } from './open-page';
import type { InstalledGuest } from './types';

const guest = (overrides: Partial<InstalledGuest> = {}): InstalledGuest => ({
  id: 'logs-demo',
  name: 'Logs demo',
  icon: 'apps',
  pageEntry: 'page/index.html',
  capabilities: { requested: [], granted: [] },
  ...overrides,
});

const item = { providerId: 'logs-demo', id: 'logs:1', title: 'Logs', url: '/repo/worktree', data: { worktree: '/repo/worktree' } };

const setSurface = (surface: 'mobile' | null): void => {
  if (surface) Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: { __OPENCHAMBER_SURFACE__: surface, location: { protocol: 'https:' } } });
  else Reflect.deleteProperty(globalThis, 'window');
};

describe('openGuestPage', () => {
  let previousWindow: PropertyDescriptor | undefined;

  beforeEach(() => {
    previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    useUIStore.getState().setOpenGuestPage(null);
  });

  afterEach(() => {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    useUIStore.getState().setOpenGuestPage(null);
  });

  test('opens the extension page with its item, replacing another main page', () => {
    setSurface(null);
    useUIStore.getState().setArchivePageOpen(true);
    expect(openGuestPage(guest(), item)).toEqual({ ok: true });
    expect(useUIStore.getState()).toMatchObject({ openGuestPageId: 'logs-demo', openGuestPageItem: item, isArchivePageOpen: false });

    expect(openGuestPage(guest(), null)).toEqual({ ok: true });
    expect(useUIStore.getState().openGuestPageItem).toBeNull();
  });

  test('refuses an extension without a page, a disabled one, and one outside the open folders', () => {
    setSurface(null);
    for (const refused of [guest({ pageEntry: undefined }), guest({ enabled: false }), guest({ folders: ['/elsewhere'] })]) {
      expect(openGuestPage(refused, item)).toMatchObject({ ok: false, code: 'UNSUPPORTED' });
    }
    expect(useUIStore.getState().openGuestPageId).toBeNull();
  });

  test('closing the page drops the item it was opened with', () => {
    setSurface(null);
    openGuestPage(guest(), item);
    useUIStore.getState().setOpenGuestPage(null);
    expect(useUIStore.getState().openGuestPageItem).toBeNull();
  });

  test('opens on the phone only when the page opted in', () => {
    setSurface('mobile');
    expect(openGuestPage(guest(), item)).toMatchObject({ ok: false, code: 'UNSUPPORTED' });
    expect(useUIStore.getState().openGuestPageId).toBeNull();
    expect(openGuestPage(guest({ pageMobile: true }), item)).toEqual({ ok: true });
    expect(useUIStore.getState().openGuestPageId).toBe('logs-demo');
  });
});
