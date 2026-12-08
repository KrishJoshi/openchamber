import type { Tone } from '@openchamber/sdk/ui';

import type { MessageKey } from '../i18n/messages/en.ts';
import type { PreviewStatus } from './preview-protocol.ts';

export const PREVIEW_STATUS_TONES = {
  none: 'neutral',
  starting: 'info',
  running: 'success',
  stopped: 'neutral',
  error: 'error',
} as const satisfies Record<PreviewStatus, Tone>;

export const PREVIEW_STATUS_LABELS = {
  none: 'preview.status.none',
  starting: 'preview.status.starting',
  running: 'preview.status.running',
  stopped: 'preview.status.stopped',
  error: 'preview.status.error',
} as const satisfies Record<PreviewStatus, MessageKey>;
