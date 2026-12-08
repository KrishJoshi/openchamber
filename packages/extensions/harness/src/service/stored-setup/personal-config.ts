import path from 'node:path';

import type { ServiceProjectAction, ServiceProjectSetupUpdate } from '@openchamber/sdk';

import { PROJECT_CONFIG_RELPATH } from '../setup/constants.ts';
import { parseProjectConfig, type ProjectAction, type ProjectConfig } from '../setup/project-config.ts';
import { readTextSafe } from '../setup/repo-scanner.ts';
import { HARNESS_DIR_RELPATH, HARNESS_PATH_REFERENCE } from './constants.ts';
import type { StoredSetup } from './schema.ts';

export type PersonalSetupWriter = (update: ServiceProjectSetupUpdate) => Promise<unknown>;

export type PersonalEntries = StoredSetup['personal'];

export type PersonalAdditions = ServiceProjectSetupUpdate['add'];

export const EMPTY_PERSONAL: PersonalEntries = { commands: [], actionIds: [] };

export const readSharedConfig = (projectRoot: string): ProjectConfig | null => {
  const raw = readTextSafe(path.join(projectRoot, PROJECT_CONFIG_RELPATH));
  return raw === null ? null : parseProjectConfig(raw).config;
};

export const pointAtStoredFiles = (command: string, filesRoot: string): string => (
  command.replace(HARNESS_PATH_REFERENCE, (_match, lead: string) => `${lead}${path.join(filesRoot, HARNESS_DIR_RELPATH)}/`)
);

const toServiceAction = (action: ProjectAction, filesRoot: string): ServiceProjectAction => {
  const result: ServiceProjectAction = { id: action.id, name: action.name, command: pointAtStoredFiles(action.command, filesRoot) };
  if (action.icon) result.icon = action.icon;
  if (action.autoOpenUrl) result.autoOpenUrl = true;
  if (action.openUrl) result.openUrl = action.openUrl;
  return result;
};

export const personalAdditionsOf = (config: ProjectConfig, shared: ProjectConfig | null, filesRoot: string): PersonalAdditions => {
  const sharedCommands = new Set([...(shared?.setupWorktree ?? []), ...(shared?.teardownWorktree ?? [])]);
  const sharedActions = new Map((shared?.projectActions ?? []).map((action) => [action.id, action.command]));
  const commands = (list: readonly string[] = []): string[] => (
    [...new Set(list.filter((command) => !sharedCommands.has(command)).map((command) => pointAtStoredFiles(command, filesRoot)))]
  );
  const additions: PersonalAdditions = {
    setupWorktree: commands(config.setupWorktree),
    teardownWorktree: commands(config.teardownWorktree),
    projectActions: (config.projectActions ?? [])
      .filter((action) => sharedActions.get(action.id) !== action.command)
      .map((action) => toServiceAction(action, filesRoot)),
  };
  if (config.setupWorktreeWait !== undefined && additions.setupWorktree.length > 0) additions.setupWorktreeWait = config.setupWorktreeWait;
  return additions;
};

export const entriesOf = (additions: PersonalAdditions): PersonalEntries => ({
  commands: [...additions.setupWorktree, ...additions.teardownWorktree],
  actionIds: additions.projectActions.map((action) => action.id),
});

export const duplicatedEntries = (personal: PersonalEntries, wanted: PersonalEntries): PersonalEntries => {
  const commands = new Set(wanted.commands);
  const actionIds = new Set(wanted.actionIds);
  return {
    commands: personal.commands.filter((command) => !commands.has(command)),
    actionIds: personal.actionIds.filter((id) => !actionIds.has(id)),
  };
};

export const withoutEntries = (personal: PersonalEntries, dropped: PersonalEntries): PersonalEntries => ({
  commands: personal.commands.filter((command) => !dropped.commands.includes(command)),
  actionIds: personal.actionIds.filter((id) => !dropped.actionIds.includes(id)),
});

export const applyPersonalSetup = async (
  write: PersonalSetupWriter,
  directory: string,
  additions: PersonalAdditions,
  previous: PersonalEntries | null,
): Promise<PersonalEntries> => {
  await write({ directory, add: additions, remove: previous ?? EMPTY_PERSONAL });
  return entriesOf(additions);
};

export const removePersonalSetup = async (write: PersonalSetupWriter, directory: string, previous: PersonalEntries): Promise<void> => {
  if (previous.commands.length === 0 && previous.actionIds.length === 0) return;
  await write({ directory, add: { setupWorktree: [], teardownWorktree: [], projectActions: [] }, remove: previous });
};
