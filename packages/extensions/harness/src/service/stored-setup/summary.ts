import type { StoredSetupSummary } from '../../shared/setup-protocol.ts';
import type { StoredSetup } from './schema.ts';

export const summarizeStoredSetup = (stored: StoredSetup | null): StoredSetupSummary | null => (stored ? {
  savedAt: stored.savedAt,
  sourceKind: stored.source.kind,
  sourceBranch: stored.source.branch,
  files: stored.files,
  savedToRepo: stored.savedToRepo,
} : null);
