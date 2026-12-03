import type { HostClient } from '@openchamber/sdk';

export const registerCommands = (host: HostClient): void => {
  host.onResolve(() => null);
};
