import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { HarnessManifest } from '../../shared/manifest.ts';
import {
  KIRI_NOT_AVAILABLE_ERROR,
  KIRI_PULL_TIMEOUT_MS,
  KIRI_UP_TIMEOUT_MS,
  PREVIEW_OVERRIDE_FILE_NAME,
  PREVIEWS_DIR_NAME,
} from './constants.ts';
import type { ExecFn, ExecOptions, ExecOutput } from './exec.ts';
import { harnessMountPath, writeHarnessMount } from './harness-mount.ts';
import {
  buildComposeArgs,
  downArgs,
  execFailureText,
  execShellArgs,
  formatPreviewError,
  logsArgs,
  pathKeyOf,
  previewHostOf,
  pullArgs,
  runningServicesArgs,
  stackProjectName,
  upArgs,
  waitForPreviewReady,
  type ComposeTarget,
  type KiriDomain,
  type Sleep,
} from './kiri-compose.ts';
import { SharedDbStacks } from './kiri-shared-db.ts';
import type { ManifestSource } from './manifest-reader.ts';

export type PreviewConfig = NonNullable<HarnessManifest['preview']>;

export type StackSpec = {
  key: string;
  worktree: string;
  projectRoot: string;
  manifest: HarnessManifest;
  preview: PreviewConfig;
  source: ManifestSource;
  filesRoot: string;
  mountHarnessDir: string | null;
};

export type StackPlan = {
  spec: StackSpec;
  projectName: string;
  projectKey: string;
  domain: KiriDomain;
  url: string;
  previewDir: string;
  target: ComposeTarget;
  env: Record<string, string>;
};

export type StartOutcome = { ok: true } | { ok: false; error: string };

export type KiriStacksDeps = {
  dataDir: string;
  kiriBin: string;
  exec: ExecFn;
  fetchFn: typeof fetch;
  sleep: Sleep;
  resolveDomain: () => Promise<KiriDomain>;
};

const needsOverride = (manifest: HarnessManifest): boolean => (
  manifest.database?.isolation === 'project' && Boolean(manifest.database.dataPath || manifest.database.service)
);

export class KiriStacks {
  private domainPromise: Promise<KiriDomain> | null = null;
  private readonly sharedDb: SharedDbStacks;

  constructor(private readonly deps: KiriStacksDeps) {
    this.sharedDb = new SharedDbStacks(deps.dataDir, (args, options) => this.kiri(args, options));
  }

  get kiriBin(): string {
    return this.deps.kiriBin;
  }

  async isAvailable(): Promise<boolean> {
    const result = await this.deps.exec(this.deps.kiriBin, ['engine', 'status']).catch(() => null);
    return result?.exitCode === 0;
  }

  domain(): Promise<KiriDomain> {
    this.domainPromise ??= this.deps.resolveDomain();
    return this.domainPromise;
  }

  previewDir(key: string): string {
    return path.join(this.deps.dataDir, PREVIEWS_DIR_NAME, key);
  }

  async plan(spec: StackSpec): Promise<StackPlan> {
    const domain = await this.domain();
    const projectName = stackProjectName(spec.key);
    const projectKey = pathKeyOf(spec.projectRoot);
    const host = previewHostOf(spec.preview.service, projectName, domain);
    const previewDir = this.previewDir(spec.key);
    const composeFiles = [path.resolve(spec.filesRoot, spec.preview.compose)];
    if (needsOverride(spec.manifest)) composeFiles.push(path.join(previewDir, PREVIEW_OVERRIDE_FILE_NAME));
    if (spec.mountHarnessDir && existsSync(harnessMountPath(previewDir))) composeFiles.push(harnessMountPath(previewDir));
    return {
      spec,
      projectName,
      projectKey,
      domain,
      url: `http://${host}`,
      previewDir,
      target: { projectName, composeFiles, projectDirectory: spec.worktree },
      env: {
        HARNESS_ASK_KEY: spec.key,
        HARNESS_PREVIEW_HOST: host,
        HARNESS_PROJECT_NAME: projectName,
        HARNESS_PROJECT_KEY: projectKey,
        HARNESS_KIRI_DOMAIN: domain,
      },
    };
  }

  async start(plan: StackPlan): Promise<StartOutcome> {
    if (!(await this.isAvailable())) return { ok: false, error: KIRI_NOT_AVAILABLE_ERROR };
    const { spec } = plan;
    const shared = await this.sharedDb.prepare({
      manifest: spec.manifest,
      worktree: spec.worktree,
      filesRoot: spec.filesRoot,
      projectRoot: spec.projectRoot,
      previewDir: plan.previewDir,
      projectKey: plan.projectKey,
      domain: plan.domain,
    });
    if (shared.error) return { ok: false, error: shared.error };
    const mountError = await this.mountHarnessDir(plan);
    if (mountError) return { ok: false, error: mountError };

    await this.compose(plan, pullArgs(), KIRI_PULL_TIMEOUT_MS);
    const up = await this.compose(plan, upArgs(), KIRI_UP_TIMEOUT_MS);
    if (up.exitCode !== 0) return this.fail(plan, `kiri compose up failed for ${plan.projectName}: ${execFailureText(up)}`);

    const migrateError = await this.migrateOnce(plan);
    if (migrateError) return this.fail(plan, migrateError);

    const ready = await waitForPreviewReady({
      url: `${plan.url}${spec.preview.healthPath}`,
      timeoutMs: spec.preview.readyTimeoutMs,
      fetchFn: this.deps.fetchFn,
      sleep: this.deps.sleep,
    });
    if (!ready) return this.fail(plan, `Preview ${plan.url} did not become ready within ${spec.preview.readyTimeoutMs}ms`);
    return { ok: true };
  }

  async stop(plan: StackPlan): Promise<ExecOutput> {
    return this.compose(plan, downArgs(false));
  }

  async teardown(plan: StackPlan): Promise<ExecOutput> {
    const result = await this.compose(plan, downArgs(true));
    await rm(plan.previewDir, { recursive: true, force: true });
    return result;
  }

  stopByKey(key: string): Promise<ExecOutput> {
    return this.kiri(['compose', '-p', stackProjectName(key), ...downArgs(false)], {});
  }

  async teardownByKey(key: string): Promise<ExecOutput> {
    const result = await this.kiri(['compose', '-p', stackProjectName(key), ...downArgs(true)], {});
    await rm(this.previewDir(key), { recursive: true, force: true });
    return result;
  }

  async logs(plan: StackPlan, tail?: number): Promise<string> {
    const result = await this.compose(plan, logsArgs(plan.spec.preview.service, tail));
    return result.stdout || result.stderr;
  }

  async isRunning(plan: StackPlan): Promise<boolean> {
    const result = await this.compose(plan, runningServicesArgs());
    return result.exitCode === 0 && result.stdout.split('\n').some((line) => line.trim() === plan.spec.preview.service);
  }

  private async mountHarnessDir(plan: StackPlan): Promise<string | null> {
    const harnessDir = plan.spec.mountHarnessDir;
    if (!harnessDir) return null;
    const options = { cwd: plan.target.projectDirectory, env: plan.env };
    const mount = await writeHarnessMount((args, execOptions) => this.kiri(args, execOptions), { target: plan.target, previewDir: plan.previewDir, harnessDir, options });
    if (mount.path && !plan.target.composeFiles.includes(mount.path)) plan.target.composeFiles.push(mount.path);
    return mount.error;
  }

  private async migrateOnce(plan: StackPlan): Promise<string | null> {
    const migrate = plan.spec.manifest.database?.migrate;
    if (!migrate) return null;
    const marker = this.sharedDb.migrateMarkerPath(plan.spec.manifest, plan.projectKey, plan.previewDir);
    if (existsSync(marker)) return null;
    const result = await this.compose(plan, execShellArgs(plan.spec.preview.service, migrate), KIRI_UP_TIMEOUT_MS);
    if (result.exitCode !== 0) return `Database migrate (${migrate}) failed: ${execFailureText(result)}`;
    await mkdir(path.dirname(marker), { recursive: true });
    await writeFile(marker, new Date().toISOString(), 'utf8');
    return null;
  }

  private async fail(plan: StackPlan, reason: string): Promise<StartOutcome> {
    return { ok: false, error: formatPreviewError(reason, await this.logs(plan)) };
  }

  private compose(plan: StackPlan, sub: string[], timeoutMs?: number): Promise<ExecOutput> {
    return this.kiri(buildComposeArgs(plan.target, sub), { cwd: plan.target.projectDirectory, env: plan.env, timeoutMs });
  }

  private kiri(args: string[], options: ExecOptions): Promise<ExecOutput> {
    return this.deps.exec(this.deps.kiriBin, args, options);
  }
}
