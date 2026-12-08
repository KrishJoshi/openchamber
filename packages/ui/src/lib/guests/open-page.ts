import type { GuestItem } from '@openchamber/sdk';

import { isContextWindow } from '@/lib/contextWindow/role';
import { isVSCodeRuntime } from '@/lib/desktop';
import { isMiniChatWindow } from '@/lib/miniChatWindow';
import { isMobileSurfaceRuntime } from '@/lib/runtimeSurface';
import { useUIStore } from '@/stores/useUIStore';

import { isGuestActive } from './capabilities.ts';
import { isGuestInFolders, useGuestScopeStore } from './folders.ts';
import type { GuestOpenSurfaceResult } from './open-surface.ts';
import { mayGuestShowOnPhone } from './phone.ts';
import type { InstalledGuest } from './types.ts';

export const guestPageMayOpenHere = (guest: InstalledGuest): boolean => (
  Boolean(guest.pageEntry)
  && !isVSCodeRuntime() && !isMiniChatWindow() && !isContextWindow()
  && (!isMobileSurfaceRuntime() || mayGuestShowOnPhone(guest, 'page'))
);

export const openGuestPage = (guest: InstalledGuest, item: GuestItem | null): GuestOpenSurfaceResult => {
  if (!guestPageMayOpenHere(guest)) {
    return { ok: false, code: 'UNSUPPORTED', message: 'This extension has no full-screen page here.' };
  }
  if (!isGuestActive(guest) || !isGuestInFolders(guest, useGuestScopeStore.getState().paths)) {
    return { ok: false, code: 'UNSUPPORTED', message: 'This extension page is not available in this project.' };
  }
  useUIStore.getState().setOpenGuestPage(guest.id, item);
  return { ok: true };
};
