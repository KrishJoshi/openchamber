import { SERVICE_MARK_TEXT_MAX, type ServiceHost, type ServiceMark } from '@openchamber/sdk';

import { PREVIEW_EVENT_TOPIC, type PreviewState } from '../../shared/preview-protocol.ts';
import { PREVIEW_MARKS } from './constants.ts';
import { describeError } from './errors.ts';

export type PreviewHostApi = Pick<ServiceHost, 'setMark' | 'setInstructions' | 'emit'>;

export const previewMarkFor = (state: PreviewState): ServiceMark | null => {
  if (state.status === 'none') return null;
  const mark = PREVIEW_MARKS[state.status];
  const detail = state.status === 'error' ? state.error?.split('\n')[0] : state.url;
  const text = detail ? `${mark.label}: ${detail}` : mark.label;
  return { icon: mark.icon, tone: mark.tone, text: text.slice(0, SERVICE_MARK_TEXT_MAX) };
};

const report = (what: string) => (cause: unknown): void => {
  console.error(`[harness] ${what} failed: ${describeError(cause)}`);
};

export class PreviewSurfaces {
  private readonly instructions = new Map<string, string>();

  constructor(private readonly host: PreviewHostApi) {}

  async publish(state: PreviewState, ownsWorktreeRow: boolean): Promise<void> {
    await Promise.all([
      this.host.emit(PREVIEW_EVENT_TOPIC, state).catch(report('preview event')),
      ownsWorktreeRow ? this.host.setMark({ directory: state.worktree }, previewMarkFor(state)).catch(report('preview mark')) : null,
    ]);
  }

  async instruct(worktree: string, text: string): Promise<void> {
    if (this.instructions.get(worktree) === text) return;
    this.instructions.set(worktree, text);
    await this.host.setInstructions(worktree, text).catch((cause: unknown) => {
      this.instructions.delete(worktree);
      report('preview instructions')(cause);
    });
  }

  async clear(removed: PreviewState): Promise<void> {
    this.instructions.delete(removed.worktree);
    await Promise.all([
      this.host.emit(PREVIEW_EVENT_TOPIC, removed).catch(report('preview event')),
      this.host.setMark({ directory: removed.worktree }, null).catch(report('preview mark')),
      this.host.setInstructions(removed.worktree, '').catch(report('preview instructions')),
    ]);
  }
}
