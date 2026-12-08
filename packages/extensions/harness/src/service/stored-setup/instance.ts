import os from 'node:os';
import path from 'node:path';

import { OPENCHAMBER_SERVICE_DATA_DIR, type ServiceHost } from '@openchamber/sdk';

import { runCommand } from '../setup/shell.ts';
import { StoredSetups } from './store.ts';
import { StoredSetupService } from './stored-setup-service.ts';

const FALLBACK_DATA_DIR_NAME = 'openchamber-harness';

type StoredListener = (projectRoot: string) => void;

const listeners = new Set<StoredListener>();
let service: StoredSetupService | null = null;

export const harnessDataDir = (env: NodeJS.ProcessEnv = process.env): string => (
  env[OPENCHAMBER_SERVICE_DATA_DIR] ?? path.join(os.tmpdir(), FALLBACK_DATA_DIR_NAME)
);

export const onSetupStored = (listener: StoredListener): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const storedSetupService = (host: Pick<ServiceHost, 'projects'>, dataDir = harnessDataDir()): StoredSetupService => {
  service ??= new StoredSetupService({
    store: new StoredSetups(dataDir),
    run: runCommand,
    writePersonal: (update) => host.projects.updateSetup(update),
    now: Date.now,
    onStored: (projectRoot) => {
      for (const listener of listeners) listener(projectRoot);
    },
  });
  return service;
};
