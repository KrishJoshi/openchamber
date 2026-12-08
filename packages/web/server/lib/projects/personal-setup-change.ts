import type { PersonalProjectSetup, PersonalSetupChange, StoredProjectSetupPatch } from './contracts.js';
import { sanitizeProjectActions, sanitizeSetupCommands } from './project-setup.js';

const mergedCommands = (added: string[], existing: string[], removed: Set<string>) => {
  const front = sanitizeSetupCommands(added);
  const kept = existing.filter((command) => !removed.has(command) && !front.includes(command));
  return sanitizeSetupCommands([...front, ...kept]);
};

export const personalSetupChangeToStored = (current: PersonalProjectSetup, { add, remove }: PersonalSetupChange): StoredProjectSetupPatch => {
  const removedCommands = new Set(sanitizeSetupCommands(remove.commands));
  const removedActionIds = new Set(remove.actionIds.map((id) => id.trim()));
  const addedActions = sanitizeProjectActions(add.projectActions);
  const addedIds = new Set(addedActions.map((action) => action.id));
  const keptActions = current.projectActions.filter((action) => !removedActionIds.has(action.id) && !addedIds.has(action.id));
  const stored: StoredProjectSetupPatch = {
    'setup-worktree': mergedCommands(add.setupWorktree, current.setupWorktree, removedCommands),
    teardownWorktree: mergedCommands(add.teardownWorktree, current.teardownWorktree, removedCommands),
    projectActions: sanitizeProjectActions([...addedActions, ...keptActions]),
  };
  if (add.setupWorktreeWait !== undefined) stored['setup-worktree-wait'] = add.setupWorktreeWait;
  return stored;
};
