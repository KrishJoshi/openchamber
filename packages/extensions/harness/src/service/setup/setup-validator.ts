import path from 'node:path';

import { HARNESS_MANIFEST_RELPATH } from '../../shared/manifest-constants.ts';
import { type HarnessManifest, harnessManifestSchema } from '../../shared/manifest.ts';
import type { SetupStepResult } from '../../shared/setup-protocol.ts';
import type { EnsurePreviewInput, PreviewController, PreviewState } from '../preview/contract.ts';
import {
  PROJECT_CONFIG_RELPATH,
  ROOT_PROJECT_PATH_ENV,
  ROOT_WORKTREE_PATH_ENV,
  SETUP_KIRI_UNAVAILABLE_MESSAGE,
  SETUP_NO_CHECKS_OUTPUT,
  SETUP_PREVIEW_SKIPPED_OUTPUT,
  SETUP_PREVIEW_UNREGISTERED_MESSAGE,
  SETUP_SUMMARY_MAX_CHARS,
} from './constants.ts';
import { checkActionsOf, parseProjectConfig, type ProjectConfig } from './project-config.ts';
import { parseJsonSafe, readTextSafe } from './repo-scanner.ts';
import type { CommandRunner } from './shell.ts';

export type ValidationStep = SetupStepResult & { output: string; preExisting: string[] };

export type SetupValidation = {
  passed: boolean;
  steps: ValidationStep[];
  failing: ValidationStep | null;
  blocker: string | null;
  previewUrl: string | null;
};

export type SetupValidatorDeps = {
  run: CommandRunner;
  preview: () => PreviewController | null;
  commandTimeoutMs: number;
  logTail: number;
};

export type ValidateInput = { projectRoot: string; worktree: string; secondaryKey: string };

type StepOutcome = { step: ValidationStep; blocker: string | null; previewUrl: string | null };

const summaryOf = (text: string): string => {
  const line = text.split('\n').map((entry) => entry.trim()).find(Boolean) ?? '';
  return line.length > SETUP_SUMMARY_MAX_CHARS ? `${line.slice(0, SETUP_SUMMARY_MAX_CHARS)}…` : line;
};

const step = (name: string, passed: boolean, output: string, extra: Partial<ValidationStep> = {}): ValidationStep => ({
  step: name,
  passed,
  summary: summaryOf(output),
  output,
  preExisting: [],
  ...extra,
});

type Loaded = { manifest: HarnessManifest; config: ProjectConfig } | { error: string };

const loadConfigs = (worktree: string): Loaded => {
  const manifestText = readTextSafe(path.join(worktree, HARNESS_MANIFEST_RELPATH));
  if (manifestText === null) return { error: `${HARNESS_MANIFEST_RELPATH} is missing.` };
  const manifest = harnessManifestSchema.safeParse(parseJsonSafe(manifestText));
  if (!manifest.success) return { error: `${HARNESS_MANIFEST_RELPATH} is invalid: ${manifest.error.message}` };
  const configText = readTextSafe(path.join(worktree, PROJECT_CONFIG_RELPATH));
  if (configText === null) return { error: `${PROJECT_CONFIG_RELPATH} is missing.` };
  const config = parseProjectConfig(configText);
  if (!config.config) return { error: config.error };
  return { manifest: manifest.data, config: config.config };
};

export class SetupValidator {
  private readonly baseline = new Map<string, boolean>();

  constructor(private readonly deps: SetupValidatorDeps) {}

  async validate(input: ValidateInput): Promise<SetupValidation> {
    const steps: ValidationStep[] = [];
    const finish = (blocker: string | null = null, previewUrl: string | null = null): SetupValidation => {
      const failing = steps.find((entry) => !entry.passed) ?? null;
      return { passed: failing === null, steps, failing, blocker, previewUrl };
    };
    const loaded = loadConfigs(input.worktree);
    if ('error' in loaded) {
      steps.push(step('manifest', false, loaded.error));
      return finish();
    }
    steps.push(step('manifest', true, `${HARNESS_MANIFEST_RELPATH} and ${PROJECT_CONFIG_RELPATH} parse.`));
    const bootstrap = await this.bootstrap(input, loaded.config);
    steps.push(bootstrap);
    if (!bootstrap.passed) return finish();
    const checks = await this.checks(input, loaded.config);
    steps.push(checks);
    if (!checks.passed) return finish();
    const preview = await this.preview(input, loaded.manifest);
    steps.push(preview.step);
    return finish(preview.blocker, preview.previewUrl);
  }

  private env(input: ValidateInput) {
    return { [ROOT_PROJECT_PATH_ENV]: input.projectRoot, [ROOT_WORKTREE_PATH_ENV]: input.projectRoot };
  }

  private async bootstrap(input: ValidateInput, config: ProjectConfig): Promise<ValidationStep> {
    const commands = config.setupWorktree ?? [];
    for (const command of commands) {
      const result = await this.deps.run({ command, cwd: input.worktree, env: this.env(input), timeoutMs: this.deps.commandTimeoutMs });
      if (result.exitCode !== 0) {
        const reason = result.timedOut ? 'timed out' : `exited ${result.exitCode}`;
        return step('bootstrap', false, `setupWorktree command ${reason}: ${command}\n${result.output}`);
      }
    }
    return step('bootstrap', true, commands.length > 0 ? `${commands.length} setupWorktree command(s) succeeded.` : 'No setupWorktree commands.');
  }

  private async passesOnProjectRoot(input: ValidateInput, command: string): Promise<boolean> {
    const cached = this.baseline.get(command);
    if (cached !== undefined) return cached;
    const result = await this.deps.run({ command, cwd: input.projectRoot, env: this.env(input), timeoutMs: this.deps.commandTimeoutMs });
    this.baseline.set(command, result.exitCode === 0);
    return result.exitCode === 0;
  }

  private async checks(input: ValidateInput, config: ProjectConfig): Promise<ValidationStep> {
    const actions = checkActionsOf(config);
    if (actions.length === 0) return step('checks', true, SETUP_NO_CHECKS_OUTPUT, { skipped: true });
    const failures: string[] = [];
    const preExisting: string[] = [];
    for (const action of actions) {
      const result = await this.deps.run({ command: action.command, cwd: input.worktree, env: this.env(input), timeoutMs: this.deps.commandTimeoutMs });
      if (result.exitCode === 0) continue;
      if (!(await this.passesOnProjectRoot(input, action.command))) {
        preExisting.push(action.command);
        continue;
      }
      failures.push(`${action.id} (${action.command}) failed:\n${result.output}`);
    }
    if (failures.length > 0) return step('checks', false, failures.join('\n\n'), { preExisting });
    const passed = actions.length - preExisting.length;
    const suffix = preExisting.length > 0 ? `; ${preExisting.length} already failing on the project root (ignored)` : '';
    return step('checks', true, `${passed} of ${actions.length} check(s) passed${suffix}.`, { preExisting });
  }

  private async ensureOne(controller: PreviewController, input: ValidateInput, label: string, key: string | undefined): Promise<{ url: string } | { error: string }> {
    try {
      const request: EnsurePreviewInput = { projectRoot: input.projectRoot, worktree: input.worktree };
      if (key) request.key = key;
      const state: PreviewState = await controller.ensure(request);
      if (state.status === 'running' && state.url) return { url: state.url };
      const logs = await controller.logs(key ?? input.worktree, this.deps.logTail).catch(() => '');
      return { error: `${label} preview ${state.status}: ${state.error ?? 'no error details'}\n${logs}` };
    } catch (error) {
      return { error: `${label} preview failed: ${error instanceof Error ? error.message : String(error)}` };
    }
  }

  private async preview(input: ValidateInput, manifest: HarnessManifest): Promise<StepOutcome> {
    if (manifest.preview === null) {
      return { step: step('preview', true, SETUP_PREVIEW_SKIPPED_OUTPUT, { skipped: true }), blocker: null, previewUrl: null };
    }
    const controller = this.deps.preview();
    const unavailable = !controller ? SETUP_PREVIEW_UNREGISTERED_MESSAGE : !(await controller.isAvailable()) ? SETUP_KIRI_UNAVAILABLE_MESSAGE : null;
    if (!controller || unavailable) {
      const message = unavailable ?? SETUP_PREVIEW_UNREGISTERED_MESSAGE;
      return { step: step('preview', false, message), blocker: message, previewUrl: null };
    }
    const stacks: Array<{ label: string; key: string | undefined }> = [{ label: 'Setup', key: undefined }];
    if (manifest.database?.isolation === 'project') stacks.push({ label: 'Second (shared DB)', key: input.secondaryKey });
    const urls: string[] = [];
    try {
      for (const stack of stacks) {
        const outcome = await this.ensureOne(controller, input, stack.label, stack.key);
        if ('error' in outcome) return { step: step('preview', false, outcome.error), blocker: null, previewUrl: null };
        urls.push(outcome.url);
      }
    } finally {
      for (const stack of stacks) {
        await controller.stop(stack.key ?? input.worktree, { removeVolumes: true }).catch(() => undefined);
      }
    }
    return { step: step('preview', true, `Preview answered at ${urls.join(' and ')}.`), blocker: null, previewUrl: urls[0] ?? null };
  }
}
