export type PreviewStatus = 'none' | 'starting' | 'running' | 'stopped' | 'error';

export type PreviewState = {
  worktree: string;
  projectRoot: string;
  key: string;
  status: PreviewStatus;
  url: string | null;
  error: string | null;
  updatedAt: number;
};

export type EnsurePreviewInput = {
  projectRoot: string;
  worktree: string;
  /** Overrides the key derived from the worktree path (setup uses this for its throwaway second stack). */
  key?: string;
};

export interface PreviewController {
  ensure(input: EnsurePreviewInput): Promise<PreviewState>;
  stop(worktree: string, options?: { removeVolumes?: boolean }): Promise<void>;
  get(worktree: string): PreviewState | null;
  list(): PreviewState[];
  logs(worktree: string, tail?: number): Promise<string>;
  isAvailable(): Promise<boolean>;
}

let controller: PreviewController | null = null;

export const registerPreviewController = (value: PreviewController): void => {
  controller = value;
};

export const getPreviewController = (): PreviewController => {
  if (!controller) throw new Error('preview controller not registered');
  return controller;
};
