import type { Tone } from '@openchamber/sdk/ui';

import type { SetupMessageKey } from '../shared/setup-messages.ts';
import type { SetupStatus } from '../shared/setup-protocol.ts';

export const SETUP_COMMAND = 'harness-setup';
export const PANEL_SURFACE = 'plugin:openchamber-builtin-harness';

export const STATUS_TONES = {
  none: 'neutral',
  pending: 'info',
  ready: 'success',
  needs_attention: 'warning',
} satisfies Record<SetupStatus, Tone>;

export const STATUS_LABELS = {
  none: 'setup.status.none',
  pending: 'setup.status.pending',
  ready: 'setup.status.ready',
  needs_attention: 'setup.status.needs_attention',
} satisfies Record<SetupStatus, SetupMessageKey>;
