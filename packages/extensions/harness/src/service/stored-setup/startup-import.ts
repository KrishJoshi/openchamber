import path from 'node:path';

import { SETUP_STORE_FILE } from '../setup/constants.ts';
import { SetupStore } from '../setup/setup-store.ts';
import type { StoredSetupService } from './stored-setup-service.ts';

export const importCommittedSetups = async (service: Pick<StoredSetupService, 'importFromBranch'>, dataDir: string): Promise<void> => {
  const records = new SetupStore(path.join(dataDir, SETUP_STORE_FILE));
  await records.load();
  for (const record of records.all()) {
    if (record.status !== 'ready') continue;
    const result = await service.importFromBranch(record.projectRoot, record.branch);
    if (result.state === 'imported') console.log(`[harness] imported the committed setup of ${record.projectRoot} from ${result.stored.source.branch}`);
    if (result.state === 'imported' && result.personalError) console.error(`[harness] ${result.personalError}`);
    if (result.state === 'error') console.error(`[harness] importing the setup of ${record.projectRoot} failed: ${result.error}`);
  }
};
