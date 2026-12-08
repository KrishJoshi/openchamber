import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { HarnessManifest } from '../../shared/manifest.ts';
import {
  CONTAINER_WORKSPACE_DIR,
  PREVIEW_MIGRATED_MARKER,
  PREVIEW_OVERRIDE_FILE_NAME,
  PROJECTS_DIR_NAME,
  SHARED_COMPOSE_RELPATH,
  SHARED_DATA_DIR_NAME,
  SHARED_MIGRATED_MARKER,
} from './constants.ts';
import type { ExecOptions, ExecOutput } from './exec.ts';
import {
  buildComposeArgs,
  buildSharedDbOverride,
  buildSharedFileDbOverride,
  execFailureText,
  formatPreviewError,
  logsArgs,
  sharedNetworkName,
  sharedProjectName,
  upArgs,
  type KiriDomain,
} from './kiri-compose.ts';

export type KiriRun = (args: string[], options: ExecOptions) => Promise<ExecOutput>;

export type SharedDbInput = {
  manifest: HarnessManifest;
  worktree: string;
  filesRoot: string;
  projectRoot: string;
  previewDir: string;
  projectKey: string;
  domain: KiriDomain;
};

export type SharedDbResult = { overridePath: string | null; error: string | null };

type Database = NonNullable<HarnessManifest['database']>;

const NO_OVERRIDE: SharedDbResult = { overridePath: null, error: null };

export class SharedDbStacks {
  private readonly started = new Map<string, Promise<string | null>>();

  constructor(
    private readonly dataDir: string,
    private readonly run: KiriRun,
  ) {}

  projectDir(projectKey: string): string {
    return path.join(this.dataDir, PROJECTS_DIR_NAME, projectKey);
  }

  migrateMarkerPath(manifest: HarnessManifest, projectKey: string, previewDir: string): string {
    return manifest.database?.isolation === 'project'
      ? path.join(this.projectDir(projectKey), SHARED_MIGRATED_MARKER)
      : path.join(previewDir, PREVIEW_MIGRATED_MARKER);
  }

  async prepare(input: SharedDbInput): Promise<SharedDbResult> {
    const database = input.manifest.database;
    const service = input.manifest.preview?.service;
    if (!database || database.isolation !== 'project' || !service) return NO_OVERRIDE;

    let override: string;
    if (database.dataPath) {
      const hostPath = path.join(this.projectDir(input.projectKey), SHARED_DATA_DIR_NAME, database.dataPath);
      await mkdir(hostPath, { recursive: true });
      override = buildSharedFileDbOverride(service, hostPath, path.posix.join(CONTAINER_WORKSPACE_DIR, database.dataPath));
    } else if (database.service) {
      const error = await this.ensureSharedStack(input, database);
      if (error) return { overridePath: null, error };
      override = buildSharedDbOverride(service, sharedNetworkName(input.projectKey));
    } else {
      return NO_OVERRIDE;
    }

    await mkdir(input.previewDir, { recursive: true });
    const overridePath = path.join(input.previewDir, PREVIEW_OVERRIDE_FILE_NAME);
    await writeFile(overridePath, override, 'utf8');
    return { overridePath, error: null };
  }

  private ensureSharedStack(input: SharedDbInput, database: Database): Promise<string | null> {
    const existing = this.started.get(input.projectKey);
    if (existing) return existing;
    const pending = this.startSharedStack(input, database).then((error) => {
      if (error) this.started.delete(input.projectKey);
      return error;
    });
    this.started.set(input.projectKey, pending);
    return pending;
  }

  private async startSharedStack(input: SharedDbInput, database: Database): Promise<string | null> {
    const projectName = sharedProjectName(input.projectKey);
    const target = {
      projectName,
      composeFiles: [path.join(input.filesRoot, SHARED_COMPOSE_RELPATH)],
      projectDirectory: input.projectRoot,
    };
    const options: ExecOptions = {
      cwd: input.projectRoot,
      env: {
        HARNESS_PROJECT_NAME: projectName,
        HARNESS_PROJECT_KEY: input.projectKey,
        HARNESS_KIRI_DOMAIN: input.domain,
      },
    };
    const up = await this.run(buildComposeArgs(target, upArgs()), options);
    if (up.exitCode === 0) return null;
    const logs = database.service ? await this.run(buildComposeArgs(target, logsArgs(database.service)), options) : null;
    return formatPreviewError(
      `Shared database stack ${projectName} failed to start: ${execFailureText(up)}`,
      logs ? logs.stdout || logs.stderr : '',
    );
  }
}
