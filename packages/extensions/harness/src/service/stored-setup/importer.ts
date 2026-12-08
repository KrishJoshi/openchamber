import { SETUP_COMMIT_MESSAGE } from '../setup/constants.ts';
import type { Git } from '../setup/shell.ts';
import { IMPORT_BRANCH_REF_GLOB } from './constants.ts';

export type ImportableBranch = { branch: string; commit: string };

const FIELD = '\u0000';

export const findImportableBranch = async (git: Git, projectRoot: string, preferred: string | null): Promise<ImportableBranch | null> => {
  const listed = await git(['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)%00%(objectname)%00%(subject)', IMPORT_BRANCH_REF_GLOB], projectRoot);
  const candidates = listed.split('\n').map((line) => line.split(FIELD)).flatMap(([branch, commit, subject]) => (
    branch && commit && subject?.trim() === SETUP_COMMIT_MESSAGE ? [{ branch, commit }] : []
  ));
  return candidates.find((candidate) => candidate.branch === preferred) ?? candidates[0] ?? null;
};
