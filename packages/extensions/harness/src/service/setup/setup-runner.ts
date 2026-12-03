import path from 'node:path';

import type { ServiceHost } from '@openchamber/sdk';

import type { DatabaseIsolation } from '../../shared/manifest.ts';
import type { SetupRecord, SetupStartRequest, SetupStartResponse, SetupStepResult } from '../../shared/setup-protocol.ts';
import type { PreviewController } from '../preview/contract.ts';
import { canonicalPath } from '../preview/worktrees.ts';
import { SETUP_AGENT_KEY_PREFIX, SETUP_SECONDARY_KEY_PREFIX, SETUP_SESSION_TITLE, SETUP_TIMED_OUT_MESSAGE } from './constants.ts';
import { detectDatabase } from './database-detect.ts';
import { draftSetup } from './manifest-draft.ts';
import { projectKeyOf } from './project-config.ts';
import { buildRepairPrompt, buildReportPrompt, buildSetupPrompt } from './setup-prompts.ts';
import type { SetupStore } from './setup-store.ts';
import type { SetupValidation, ValidateInput } from './setup-validator.ts';
import { commitSetup, createSetupWorktree, resolveRepoRoot, writeDraftFiles } from './setup-workspace.ts';
import type { CommandRunner } from './shell.ts';
import type { TurnWaiter } from './turn-waiter.ts';

export type Validator = { validate: (input: ValidateInput) => Promise<SetupValidation> };

export type SetupRunnerDeps = {
  sessions: Pick<ServiceHost['sessions'], 'start' | 'send'>;
  publish: (record: SetupRecord) => void;
  store: SetupStore;
  run: CommandRunner;
  createValidator: () => Validator;
  preview: () => Pick<PreviewController, 'stop'> | null;
  waitForTurn: TurnWaiter;
  detectDomain: () => Promise<string>;
  now: () => number;
  randomKey: () => string;
  dataDir: string;
  maxRepairs: number;
  totalTimeoutMs: number;
};

type Outcome = { passed: boolean; detail: string | null; previewUrl: string | null; timedOut: boolean };

type Job = {
  record: SetupRecord;
  steps: SetupStepResult[];
  deadline: number;
  sandboxKey: string | null;
};

const pendingRecord = (projectRoot: string, isolation: DatabaseIsolation | null, databaseKind: SetupRecord['databaseKind'], now: number): SetupRecord => ({
  projectRoot,
  status: 'pending',
  phase: 'Starting',
  sessionId: null,
  branch: null,
  worktree: null,
  databaseIsolation: isolation,
  databaseKind,
  steps: [],
  previewUrl: null,
  detail: null,
  repairAttempts: 0,
  updatedAt: now,
});

export class SetupRunner {
  private readonly active = new Map<string, Promise<void>>();

  constructor(private readonly deps: SetupRunnerDeps) {}

  async status(directory: string): Promise<SetupRecord | null> {
    await this.deps.store.load();
    const canonical = canonicalPath(directory);
    const projectRoot = await resolveRepoRoot(this.deps.run, canonical).catch(() => canonical);
    return this.deps.store.get(canonicalPath(projectRoot));
  }

  async start(request: SetupStartRequest): Promise<SetupStartResponse> {
    await this.deps.store.load();
    let projectRoot: string;
    try {
      projectRoot = canonicalPath(await resolveRepoRoot(this.deps.run, canonicalPath(request.projectRoot)));
    } catch (error) {
      return { state: 'error', error: `Not a git repository: ${error instanceof Error ? error.message : String(error)}` };
    }
    const previous = this.deps.store.get(projectRoot);
    if (this.active.has(projectRoot) && previous) return { state: 'busy', record: previous };
    const database = detectDatabase(projectRoot);
    const isolation = request.databaseIsolation ?? previous?.databaseIsolation ?? null;
    if (database && !isolation) return { state: 'needs_isolation', databaseKind: database.kind };
    const record = pendingRecord(projectRoot, database ? isolation : null, database?.kind ?? null, this.deps.now());
    await this.save(record);
    const job = this.execute({ record, steps: [], deadline: this.deps.now() + this.deps.totalTimeoutMs, sandboxKey: null })
      .catch((error) => console.error(`[harness] setup for ${projectRoot} failed to finish`, error))
      .finally(() => this.active.delete(projectRoot));
    this.active.set(projectRoot, job);
    return { state: 'started', record };
  }

  async waitForIdle(): Promise<void> {
    await Promise.allSettled([...this.active.values()]);
  }

  private async save(record: SetupRecord): Promise<void> {
    await this.deps.store.put(record);
    this.deps.publish(record);
  }

  private async patch(job: Job, changes: Partial<SetupRecord>): Promise<void> {
    job.record = { ...job.record, ...changes, steps: [...job.steps], updatedAt: this.deps.now() };
    await this.save(job.record);
  }

  private async execute(job: Job): Promise<void> {
    let outcome: Outcome = { passed: false, detail: null, previewUrl: null, timedOut: false };
    try {
      outcome = await this.prepareAndValidate(job);
    } catch (error) {
      outcome = { ...outcome, detail: `Setup crashed: ${error instanceof Error ? error.message : String(error)}` };
    }
    await this.finish(job, outcome);
  }

  private async prepareAndValidate(job: Job): Promise<Outcome> {
    const { projectRoot } = job.record;
    await this.patch(job, { phase: 'Creating the setup worktree' });
    const { branch, worktree } = await createSetupWorktree(this.deps.run, projectRoot, this.deps.dataDir);
    await this.patch(job, { branch, worktree, phase: 'Writing the draft' });

    const projectKey = projectKeyOf(projectRoot);
    const domain = await this.deps.detectDomain();
    const draft = draftSetup({ repoPath: worktree, projectRoot, databaseIsolation: job.record.databaseIsolation, projectKey, domain });
    const written = await writeDraftFiles(worktree, draft.files);
    job.steps.push({ step: 'draft', passed: true, summary: `Wrote ${written.join(', ')}` });

    const key = `${SETUP_AGENT_KEY_PREFIX}${this.deps.randomKey()}`;
    job.sandboxKey = key;
    const prompt = buildSetupPrompt({
      projectName: path.basename(projectRoot),
      branch,
      manifest: draft.manifest,
      files: written,
      notes: draft.notes,
      missingEnvHints: draft.missingEnvHints,
      sandbox: draft.manifest.preview ? { key, projectKey, domain } : null,
    });
    await this.patch(job, { phase: 'The agent is reviewing the draft' });
    const { sessionId } = await this.deps.sessions.start({ prompt, directory: worktree, title: SETUP_SESSION_TITLE });
    await this.patch(job, { sessionId });
    const turn = await this.deps.waitForTurn(sessionId, job.deadline);
    if (turn === 'timeout') return { passed: false, detail: SETUP_TIMED_OUT_MESSAGE, previewUrl: null, timedOut: true };
    job.steps.push({ step: 'agent', passed: turn === 'finished', summary: turn === 'finished' ? 'The agent finished its pass.' : 'The agent\'s turn failed; validating what it left.' });
    return this.validateWithRepairs(job, { projectRoot, worktree, secondaryKey: `${SETUP_SECONDARY_KEY_PREFIX}${key}` }, sessionId);
  }

  private async validateWithRepairs(job: Job, input: ValidateInput, sessionId: string): Promise<Outcome> {
    const validator = this.deps.createValidator();
    const fixed = [...job.steps];
    for (let repairs = 0; ; repairs += 1) {
      await this.patch(job, { phase: 'Validating', repairAttempts: repairs });
      const validation = await validator.validate(input);
      job.steps.splice(0, job.steps.length, ...fixed, ...validation.steps.map(({ step, passed, summary, skipped }) => ({ step, passed, summary, skipped })));
      const failing = validation.failing;
      if (validation.passed || validation.blocker || !failing) {
        return { passed: validation.passed, detail: validation.blocker, previewUrl: validation.previewUrl, timedOut: false };
      }
      if (repairs >= this.deps.maxRepairs) {
        return { passed: false, detail: `Validation still fails at the ${failing.step} step after ${repairs} repair attempts.`, previewUrl: null, timedOut: false };
      }
      if (this.deps.now() >= job.deadline) return { passed: false, detail: SETUP_TIMED_OUT_MESSAGE, previewUrl: null, timedOut: true };
      await this.patch(job, { phase: `The agent is repairing the ${failing.step} step (attempt ${repairs + 1} of ${this.deps.maxRepairs})`, repairAttempts: repairs + 1 });
      await this.deps.sessions.send(sessionId, buildRepairPrompt(failing, repairs + 1, this.deps.maxRepairs));
      if (await this.deps.waitForTurn(sessionId, job.deadline) === 'timeout') {
        return { passed: false, detail: SETUP_TIMED_OUT_MESSAGE, previewUrl: null, timedOut: true };
      }
    }
  }

  private async commit(job: Job, outcome: Outcome): Promise<Outcome> {
    const { worktree, branch } = job.record;
    if (!worktree) return outcome;
    try {
      const committed = await commitSetup(this.deps.run, worktree);
      job.steps.push({ step: 'commit', passed: true, summary: committed ? `Committed on ${branch}.` : 'Nothing to commit.' });
      return outcome;
    } catch (error) {
      const detail = `Committing the setup branch failed: ${error instanceof Error ? error.message : String(error)}`;
      job.steps.push({ step: 'commit', passed: false, summary: detail });
      return { ...outcome, passed: false, detail: outcome.detail ?? detail };
    }
  }

  private async releasePreviews(job: Job): Promise<void> {
    const controller = this.deps.preview();
    const { worktree } = job.record;
    if (!controller || !worktree) return;
    const targets = job.sandboxKey ? [worktree, job.sandboxKey, `${SETUP_SECONDARY_KEY_PREFIX}${job.sandboxKey}`] : [worktree];
    await this.patch(job, { phase: 'Tearing down the setup previews' });
    for (const target of targets) {
      await controller.stop(target, { removeVolumes: true }).catch((error) => console.error(`[harness] setup preview teardown for ${target} failed`, error));
    }
  }

  private async finish(job: Job, initial: Outcome): Promise<void> {
    const outcome = await this.commit(job, initial);
    const failing = job.steps.find((entry) => !entry.passed);
    const detail = outcome.passed ? null : (outcome.detail ?? (failing ? `Setup failed at the ${failing.step} step.` : 'Setup did not complete.'));
    await this.releasePreviews(job);
    await this.patch(job, { status: outcome.passed ? 'ready' : 'needs_attention', phase: null, previewUrl: outcome.previewUrl, detail });
    const { sessionId, branch } = job.record;
    if (!sessionId || outcome.timedOut) return;
    const report = buildReportPrompt({ passed: outcome.passed, branch: branch ?? '', detail, steps: job.steps, previewUrl: outcome.previewUrl });
    await this.deps.sessions.send(sessionId, report).catch((error) => console.error('[harness] setup report was not sent', error));
  }
}
