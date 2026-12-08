import { HARNESS_MANIFEST_RELPATH } from '../../shared/manifest-constants.ts';
import { type DatabaseIsolation, harnessManifestSchema } from '../../shared/manifest.ts';
import { canonicalPath } from '../preview/worktrees.ts';
import { PROJECT_CONFIG_RELPATH, PROJECT_CONFIG_VERSION } from '../setup/constants.ts';
import { parseProjectConfig, type ProjectConfig } from '../setup/project-config.ts';
import { parseJsonSafe } from '../setup/repo-scanner.ts';
import { type CommandRunner, gitRunner } from '../setup/shell.ts';
import { captureRefFiles, readRefText } from './capture.ts';
import { findImportableBranch } from './importer.ts';
import {
  applyPersonalSetup,
  duplicatedEntries,
  EMPTY_PERSONAL,
  entriesOf,
  type PersonalSetupWriter,
  personalAdditionsOf,
  readSharedConfig,
  removePersonalSetup,
  withoutEntries,
} from './personal-config.ts';
import type { StoredSetup, StoredSetupSource } from './schema.ts';
import type { StoredSetups } from './store.ts';

export type StoredSetupServiceDeps = {
  store: StoredSetups;
  run: CommandRunner;
  writePersonal: PersonalSetupWriter;
  now: () => number;
  onStored?: (projectRoot: string) => void;
};

export type PersistInput = {
  projectRoot: string;
  files: Record<string, string>;
  config: ProjectConfig;
  databaseIsolation: DatabaseIsolation | null;
  source: StoredSetupSource;
  savedToRepo?: StoredSetup['savedToRepo'];
};

export type PersistResult = { stored: StoredSetup; personalError: string | null };

export type ImportResult =
  | { state: 'imported'; stored: StoredSetup; personalError: string | null }
  | { state: 'exists' | 'none' }
  | { state: 'error'; error: string };

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class StoredSetupService {
  constructor(private readonly deps: StoredSetupServiceDeps) {}

  read(projectRoot: string): Promise<StoredSetup | null> {
    return this.deps.store.read(canonicalPath(projectRoot));
  }

  filesRootOf(projectRoot: string): string {
    return this.deps.store.filesRootOf(canonicalPath(projectRoot));
  }

  list(): Promise<StoredSetup[]> {
    return this.deps.store.list();
  }

  async persist(input: PersistInput): Promise<PersistResult> {
    const projectRoot = canonicalPath(input.projectRoot);
    const previous = await this.deps.store.read(projectRoot);
    const stored = await this.deps.store.save({
      projectRoot,
      savedAt: this.deps.now(),
      source: input.source,
      files: input.files,
      databaseIsolation: input.databaseIsolation,
      config: input.config,
      personal: previous?.personal ?? EMPTY_PERSONAL,
      savedToRepo: input.savedToRepo ?? null,
    });
    this.deps.onStored?.(projectRoot);
    const additions = personalAdditionsOf(input.config, readSharedConfig(projectRoot), this.deps.store.filesRootOf(projectRoot));
    try {
      const personal = await applyPersonalSetup(this.deps.writePersonal, projectRoot, additions, previous?.personal ?? null);
      return { stored: await this.deps.store.update(projectRoot, { personal }) ?? stored, personalError: null };
    } catch (error) {
      return { stored, personalError: `Saving the commands to your OpenChamber project settings failed: ${message(error)}` };
    }
  }

  async importFromBranch(rawProjectRoot: string, preferredBranch: string | null): Promise<ImportResult> {
    const projectRoot = canonicalPath(rawProjectRoot);
    if (await this.deps.store.read(projectRoot)) return { state: 'exists' };
    const git = gitRunner(this.deps.run);
    try {
      const found = await findImportableBranch(git, projectRoot, preferredBranch);
      if (!found) return { state: 'none' };
      const files = await captureRefFiles(git, projectRoot, found.commit);
      const manifest = harnessManifestSchema.safeParse(parseJsonSafe(files[HARNESS_MANIFEST_RELPATH] ?? ''));
      if (!manifest.success) return { state: 'error', error: `${found.branch} has no valid ${HARNESS_MANIFEST_RELPATH}` };
      const configText = await readRefText(git, projectRoot, found.commit, PROJECT_CONFIG_RELPATH);
      const config = (configText === null ? null : parseProjectConfig(configText).config) ?? { version: PROJECT_CONFIG_VERSION };
      const { stored, personalError } = await this.persist({
        projectRoot,
        files,
        config,
        databaseIsolation: manifest.data.database?.isolation ?? null,
        source: { kind: 'import', branch: found.branch, commit: found.commit },
        savedToRepo: { branch: found.branch, commit: found.commit, at: this.deps.now() },
      });
      return { state: 'imported', stored, personalError };
    } catch (error) {
      return { state: 'error', error: message(error) };
    }
  }

  async forget(rawProjectRoot: string): Promise<boolean> {
    const projectRoot = canonicalPath(rawProjectRoot);
    const stored = await this.deps.store.read(projectRoot);
    if (!stored) return false;
    await removePersonalSetup(this.deps.writePersonal, projectRoot, stored.personal);
    await this.deps.store.forget(projectRoot);
    return true;
  }

  async dropRepoDuplicates(rawProjectRoot: string): Promise<StoredSetup | null> {
    const projectRoot = canonicalPath(rawProjectRoot);
    const stored = await this.deps.store.read(projectRoot);
    if (!stored) return null;
    const wanted = entriesOf(personalAdditionsOf(stored.config, readSharedConfig(projectRoot), this.deps.store.filesRootOf(projectRoot)));
    const duplicated = duplicatedEntries(stored.personal, wanted);
    if (duplicated.commands.length === 0 && duplicated.actionIds.length === 0) return stored;
    await removePersonalSetup(this.deps.writePersonal, projectRoot, duplicated);
    return await this.deps.store.update(projectRoot, { personal: withoutEntries(stored.personal, duplicated) }) ?? stored;
  }

  async dropAllRepoDuplicates(): Promise<void> {
    for (const stored of await this.deps.store.list()) {
      await this.dropRepoDuplicates(stored.projectRoot).catch((error: unknown) => {
        console.error(`[harness] dropping the repository's duplicate setup commands for ${stored.projectRoot} failed: ${message(error)}`);
      });
    }
  }

  markSavedToRepo(projectRoot: string, savedToRepo: NonNullable<StoredSetup['savedToRepo']>): Promise<StoredSetup | null> {
    return this.deps.store.update(canonicalPath(projectRoot), { savedToRepo });
  }
}
