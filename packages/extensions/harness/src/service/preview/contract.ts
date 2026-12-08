import type { PreviewState } from '../../shared/preview-protocol.ts';

export type { PreviewState, PreviewStatus } from '../../shared/preview-protocol.ts';

export type EnsurePreviewInput = {
  projectRoot: string;
  worktree: string;
  key?: string;
};

export type PreviewStackTarget = {
  state: PreviewState;
  projectName: string;
  kiriBin: string;
  composeArgs: string[];
  cwd: string;
  env: Record<string, string>;
};

export interface PreviewController {
  ensure(input: EnsurePreviewInput): Promise<PreviewState>;
  restart(worktreeOrKey: string): Promise<PreviewState>;
  stop(worktreeOrKey: string, options?: { removeVolumes?: boolean }): Promise<void>;
  get(worktreeOrKey: string): PreviewState | null;
  list(): PreviewState[];
  logs(worktreeOrKey: string, tail?: number): Promise<string>;
  stackTarget(worktreeOrKey: string): Promise<PreviewStackTarget | null>;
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

export type WorktreeResolver = {
  resolve(directory: string): Promise<{ worktree: string; projectRoot: string } | null>;
};

let resolver: WorktreeResolver | null = null;

export const registerWorktreeResolver = (value: WorktreeResolver): void => {
  resolver = value;
};

export const getWorktreeResolver = (): WorktreeResolver => {
  if (!resolver) throw new Error('worktree resolver not registered');
  return resolver;
};
