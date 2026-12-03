import type { AttachIssueRequest, HostClient } from '@openchamber/sdk';

import type { DatabaseIsolation } from '../shared/manifest.ts';
import { DATABASE_ISOLATIONS } from '../shared/manifest-constants.ts';
import { startSetup } from '../shared/setup-client.ts';
import { createSetupTranslator } from '../shared/setup-messages.ts';
import { PANEL_SURFACE, SETUP_COMMAND } from './constants.ts';

const t = createSetupTranslator();

const isolationFrom = (args: string): DatabaseIsolation | undefined => DATABASE_ISOLATIONS.find((value) => value === args.trim().toLowerCase());

const runSetupCommand = async (host: HostClient, directory: string | null, args: string): Promise<AttachIssueRequest | null> => {
  if (!directory) throw new Error(t('setup.command.noProject'));
  const response = await startSetup(host, directory, isolationFrom(args));
  if (response.state === 'error') throw new Error(response.error);
  if (response.state === 'needs_isolation') {
    await host.toast({ kind: 'info', message: t('setup.command.choose') });
    await host.openSurface(PANEL_SURFACE).catch(() => undefined);
    return null;
  }
  await host.toast({ kind: 'info', message: t(response.state === 'busy' ? 'setup.command.busy' : 'setup.command.started') });
  return null;
};

export const registerCommands = (host: HostClient, currentDirectory: () => string | null): void => {
  host.onResolve(({ command, args }) => (command === SETUP_COMMAND ? runSetupCommand(host, currentDirectory(), args) : Promise.resolve(null)));
};
