
import { z } from 'zod';

import { pathKeyOf } from '../preview/kiri-compose.ts';
import type { InferredCommands } from './command-inferrer.ts';
import {
  CHECK_ACTION_IDS,
  CHECK_ACTIONS,
  PROJECT_CONFIG_VERSION,
  ROOT_PROJECT_PATH_ENV,
} from './constants.ts';
import { ENV_EXAMPLE_SUFFIX } from './discovery-constants.ts';
import { parseJsonSafe } from './repo-scanner.ts';

const projectActionSchema = z.object({
  id: z.string().trim().min(1),
  name: z.string().trim().min(1),
  command: z.string().trim().min(1),
  icon: z.string().optional(),
  autoOpenUrl: z.literal(true).optional(),
  openUrl: z.string().optional(),
}).loose();

export const projectConfigSchema = z.object({
  version: z.literal(PROJECT_CONFIG_VERSION),
  setupWorktree: z.array(z.string()).optional(),
  setupWorktreeWait: z.boolean().optional(),
  teardownWorktree: z.array(z.string()).optional(),
  projectActions: z.array(projectActionSchema).optional(),
}).loose();

export type ProjectConfig = z.infer<typeof projectConfigSchema>;
export type ProjectAction = z.infer<typeof projectActionSchema>;

export type ProjectConfigRead = { config: ProjectConfig; error: null } | { config: null; error: string };

export const parseProjectConfig = (raw: string): ProjectConfigRead => {
  const result = projectConfigSchema.safeParse(parseJsonSafe(raw));
  if (result.success) return { config: result.data, error: null };
  return { config: null, error: `.openchamber/project.json is invalid: ${z.prettifyError(result.error)}` };
};

export const shellQuote = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`;

const envCopyCommand = (paths: readonly string[]): string | null => {
  if (paths.length === 0) return null;
  const list = paths.map(shellQuote).join(' ');
  return `for f in ${list}; do if [ ! -e "$f" ] && [ -f "$${ROOT_PROJECT_PATH_ENV}/$f" ]; then mkdir -p "$(dirname "$f")" && cp "$${ROOT_PROJECT_PATH_ENV}/$f" "$f"; fi; done`;
};

const envStubCommand = (examples: readonly string[]): string | null => {
  const targets = examples.filter((file) => file.endsWith(ENV_EXAMPLE_SUFFIX)).map((file) => file.slice(0, -ENV_EXAMPLE_SUFFIX.length));
  if (targets.length === 0) return null;
  return `for f in ${targets.map(shellQuote).join(' ')}; do if [ ! -e "$f" ] && [ -f "$f${ENV_EXAMPLE_SUFFIX}" ]; then cp "$f${ENV_EXAMPLE_SUFFIX}" "$f"; fi; done`;
};

export type ProjectConfigDraftInput = {
  commands: InferredCommands;
  envCopyPaths: readonly string[];
  stubFromExample: readonly string[];
};

export const draftProjectConfig = (input: ProjectConfigDraftInput): ProjectConfig => {
  const setupWorktree = [
    envCopyCommand(input.envCopyPaths),
    envStubCommand(input.stubFromExample),
    input.commands.install,
    input.commands.setup,
  ].filter((command): command is string => Boolean(command));
  const projectActions: ProjectAction[] = [];
  for (const id of CHECK_ACTION_IDS) {
    const command = input.commands[id];
    if (command) projectActions.push({ id, ...CHECK_ACTIONS[id], command });
  }
  return { version: PROJECT_CONFIG_VERSION, setupWorktree, setupWorktreeWait: true, projectActions };
};

const mergeCommands = (ours: readonly string[] = [], theirs: readonly string[] = []): string[] => (
  [...ours, ...theirs.filter((command) => !ours.includes(command))]
);

export const mergeProjectConfig = (draft: ProjectConfig, existing: ProjectConfig | null): ProjectConfig => {
  if (!existing) return draft;
  const ownIds = new Set((draft.projectActions ?? []).map((action) => action.id));
  const merged: ProjectConfig = {
    ...existing,
    version: PROJECT_CONFIG_VERSION,
    setupWorktree: mergeCommands(draft.setupWorktree, existing.setupWorktree),
    setupWorktreeWait: draft.setupWorktreeWait,
    projectActions: [...(draft.projectActions ?? []), ...(existing.projectActions ?? []).filter((action) => !ownIds.has(action.id))],
  };
  const teardown = mergeCommands(draft.teardownWorktree, existing.teardownWorktree);
  if (teardown.length > 0) merged.teardownWorktree = teardown;
  return merged;
};

export const checkActionsOf = (config: ProjectConfig): ProjectAction[] => {
  const ids: readonly string[] = CHECK_ACTION_IDS;
  return (config.projectActions ?? []).filter((action) => ids.includes(action.id));
};

export const projectKeyOf = (projectRoot: string): string => pathKeyOf(projectRoot);

