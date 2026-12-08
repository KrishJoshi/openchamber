import { existsSync } from 'node:fs';
import path from 'node:path';

import type { ServiceHost } from '@openchamber/sdk';

import type { DatabaseIsolation } from '../../shared/manifest.ts';
import type {
  SetupContinuation,
  SetupContinueRequest,
  SetupRecord,
  SetupStartRequest,
  SetupStartResponse,
  SetupStepResult,
} from '../../shared/setup-protocol.ts';
import type { PreviewController } from '../preview/contract.ts';
import { canonicalPath } from '../preview/worktrees.ts';
import type { StoredSetupService } from '../stored-setup/stored-setup-service.ts';
import {
  SETUP_AGENT_KEY_PREFIX,
  SETUP_CONFIG_SAVED_SUMMARY,
  SETUP_FAILURE_TAIL_CHARS,
  SETUP_NOTHING_TO_CONTINUE_MESSAGE,
  SETUP_REPORT_WAIT_MS,
  SETUP_SECONDARY_KEY_PREFIX,
  SETUP_SESSION_TITLE,
  setupTimedOutMessage,
} from './constants.ts';
import { detectDatabase } from './database-detect.ts';
import { draftSetup } from './manifest-draft.ts';
import { projectKeyOf } from './project-config.ts';
import { buildContinuePrompt, buildRepairPrompt, buildReportPrompt, buildSetupPrompt } from './setup-prompts.ts';
import type { SetupStore } from './setup-store.ts';
import type { SetupValidation, ValidateInput, ValidationStep } from './setup-validator.ts';
import { readSetupOutput } from './setup-output.ts';
import { commitSetup, createSetupWorktree, removeSetupWorktree, resolveRepoRoot, writeDraftFiles } from './setup-workspace.ts';
import { type CommandRunner, tailText } from './shell.ts';
import type { TurnWaiter } from './turn-waiter.ts';

export type Validator = { validate: (input: ValidateInput) => Promise<SetupValidation> };

export type SetupRunnerDeps = {
  sessions: Pick<ServiceHost['sessions'], 'start' | 'send'>;
  publish: (record: SetupRecord) => void;
  store: SetupStore;
  run: CommandRunner;
  createValidator: () => Validator;
  preview: () => Pick<PreviewController, 'stop'> | null;
  stored: Pick<StoredSetupService, 'persist'>;
  waitForTurn: TurnWaiter;
  detectDomain: () => Promise<string>;
  now: () => number;
  randomKey: () => string;
  dataDir: string;
  maxRepairs: number;
  wallTimeMs: (worktree: string) => number;
};

type Outcome = {
  passed: boolean;
  detail: string | null;
  previewUrl: string | null;
  timedOut: boolean;
  continuable: boolean;
  failing: ValidationStep | null;
};

const FAILED: Outcome = { passed: false, detail: null, previewUrl: null, timedOut: false, continuable: false, failing: null };

type Job = {
  record: SetupRecord;
  steps: SetupStepResult[];
  deadline: number;
  wallTimeMs: number;
  sandboxKey: string | null;
};

type PendingInput = { projectRoot: string; isolation: DatabaseIsolation | null; databaseKind: SetupRecord['databaseKind']; saveToRepo: boolean; now: number };

const pendingRecord = ({ projectRoot, isolation, databaseKind, saveToRepo, now }: PendingInput): SetupRecord => ({
  projectRoot,
  saveToRepo,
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
  continuation: null,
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
    const record = pendingRecord({
      projectRoot,
      isolation: database ? isolation : null,
      databaseKind: database?.kind ?? null,
      saveToRepo: request.saveToRepo ?? false,
      now: this.deps.now(),
    });
    await this.save(record);
    const job: Job = { record, steps: [], deadline: Number.POSITIVE_INFINITY, wallTimeMs: 0, sandboxKey: null };
    this.launch(job, () => this.prepareAndValidate(job));
    return { state: 'started', record };
  }

  async continue(request: SetupContinueRequest): Promise<SetupStartResponse> {
    await this.deps.store.load();
    let projectRoot: string;
    try {
      projectRoot = canonicalPath(await resolveRepoRoot(this.deps.run, canonicalPath(request.projectRoot)));
    } catch (error) {
      return { state: 'error', error: `Not a git repository: ${error instanceof Error ? error.message : String(error)}` };
    }
    const previous = this.deps.store.get(projectRoot);
    if (this.active.has(projectRoot) && previous) return { state: 'busy', record: previous };
    const { continuation, worktree, sessionId } = previous ?? {};
    if (!previous || previous.status !== 'needs_attention' || !continuation || !worktree || !sessionId || !existsSync(worktree)) {
      return { state: 'error', error: SETUP_NOTHING_TO_CONTINUE_MESSAGE };
    }
    const steps = previous.steps.filter((entry) => entry.step === 'draft' || entry.step === 'agent');
    const record: SetupRecord = { ...previous, status: 'pending', phase: 'Continuing', detail: null, previewUrl: null, repairAttempts: 0, continuation: null, steps, updatedAt: this.deps.now() };
    await this.save(record);
    const wallTimeMs = this.deps.wallTimeMs(worktree);
    const job: Job = { record, steps, deadline: this.deps.now() + wallTimeMs, wallTimeMs, sandboxKey: continuation.sandboxKey };
    this.launch(job, () => this.resumeAndValidate(job, continuation, worktree, sessionId));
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

  private launch(job: Job, run: () => Promise<Outcome>): void {
    const { projectRoot } = job.record;
    const running = this.execute(job, run)
      .catch((error) => console.error(`[harness] setup for ${projectRoot} failed to finish`, error))
      .finally(() => this.active.delete(projectRoot));
    this.active.set(projectRoot, running);
  }

  private async execute(job: Job, run: () => Promise<Outcome>): Promise<void> {
    let outcome = FAILED;
    try {
      outcome = await run();
    } catch (error) {
      outcome = { ...FAILED, detail: `Setup crashed: ${error instanceof Error ? error.message : String(error)}` };
    }
    await this.finish(job, outcome);
  }

  private timedOut(job: Job, failing: ValidationStep | null = null): Outcome {
    return { ...FAILED, detail: setupTimedOutMessage(job.wallTimeMs), timedOut: true, continuable: true, failing };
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
    job.wallTimeMs = this.deps.wallTimeMs(worktree);
    job.deadline = this.deps.now() + job.wallTimeMs;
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
    if (turn === 'timeout') return this.timedOut(job);
    job.steps.push({ step: 'agent', passed: turn === 'finished', summary: turn === 'finished' ? 'The agent finished its pass.' : 'The agent\'s turn failed; validating what it left.' });
    return this.validateWithRepairs(job, { projectRoot, worktree, secondaryKey: `${SETUP_SECONDARY_KEY_PREFIX}${key}` }, sessionId);
  }

  private async resumeAndValidate(job: Job, continuation: SetupContinuation, worktree: string, sessionId: string): Promise<Outcome> {
    const key = job.sandboxKey ?? `${SETUP_AGENT_KEY_PREFIX}${this.deps.randomKey()}`;
    job.sandboxKey = key;
    await this.patch(job, { phase: 'The agent is continuing the setup' });
    await this.deps.sessions.send(sessionId, buildContinuePrompt(continuation.failing));
    const turn = await this.deps.waitForTurn(sessionId, job.deadline);
    if (turn === 'timeout') return this.timedOut(job);
    const agentStep = { step: 'agent', passed: turn === 'finished', summary: turn === 'finished' ? 'The agent finished its continued pass.' : 'The agent\'s turn failed; validating what it left.' };
    job.steps.splice(0, job.steps.length, ...job.steps.filter((entry) => entry.step !== 'agent'), agentStep);
    return this.validateWithRepairs(job, { projectRoot: job.record.projectRoot, worktree, secondaryKey: `${SETUP_SECONDARY_KEY_PREFIX}${key}` }, sessionId);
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
        return { ...FAILED, passed: validation.passed, detail: validation.blocker, previewUrl: validation.previewUrl };
      }
      if (repairs >= this.deps.maxRepairs) {
        return { ...FAILED, detail: `Validation still fails at the ${failing.step} step after ${repairs} repair attempts.`, continuable: true, failing };
      }
      if (this.deps.now() >= job.deadline) return this.timedOut(job, failing);
      await this.patch(job, { phase: `The agent is repairing the ${failing.step} step (attempt ${repairs + 1} of ${this.deps.maxRepairs})`, repairAttempts: repairs + 1 });
      await this.deps.sessions.send(sessionId, buildRepairPrompt(failing, repairs + 1, this.deps.maxRepairs));
      if (await this.deps.waitForTurn(sessionId, job.deadline) === 'timeout') return this.timedOut(job);
    }
  }

  private async commit(job: Job): Promise<string | null> {
    const { worktree, branch } = job.record;
    if (!worktree) return null;
    const committed = await commitSetup(this.deps.run, worktree);
    job.steps.push({ step: 'commit', passed: true, summary: committed ? `Committed on ${branch}.` : 'Nothing to commit.' });
    return committed ? branch : null;
  }

  private async storeSetup(job: Job, outcome: Outcome): Promise<Outcome> {
    const { worktree, projectRoot } = job.record;
    if (!worktree) return outcome;
    try {
      const output = await readSetupOutput(this.deps.run, projectRoot, worktree);
      const committedBranch = job.record.saveToRepo ? await this.commit(job) : null;
      const savedToRepo = committedBranch ? { branch: committedBranch, commit: null, at: this.deps.now() } : null;
      const { personalError } = await this.deps.stored.persist({ projectRoot, ...output, databaseIsolation: job.record.databaseIsolation, savedToRepo });
      job.steps.push({ step: 'store', passed: true, summary: `Stored ${Object.keys(output.files).length} setup file(s) in Harness.` });
      job.steps.push({ step: 'config', passed: personalError === null, summary: personalError ?? SETUP_CONFIG_SAVED_SUMMARY });
      return outcome;
    } catch (error) {
      const detail = `Storing the setup failed: ${error instanceof Error ? error.message : String(error)}`;
      job.steps.push({ step: 'store', passed: false, summary: detail });
      return { ...outcome, passed: false, detail };
    }
  }

  private async removeWorktree(job: Job): Promise<void> {
    const { projectRoot, worktree, branch } = job.record;
    if (!worktree) return;
    try {
      await removeSetupWorktree(this.deps.run, projectRoot, worktree, branch);
      await this.patch(job, { worktree: null, branch: null });
    } catch (error) {
      console.error(`[harness] removing the setup worktree ${worktree} failed`, error);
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
    const outcome = initial.passed ? await this.storeSetup(job, initial) : initial;
    const failing = job.steps.find((entry) => !entry.passed);
    const detail = outcome.passed ? null : (outcome.detail ?? (failing ? `Setup failed at the ${failing.step} step.` : 'Setup did not complete.'));
    await this.releasePreviews(job);
    await this.patch(job, { status: outcome.passed ? 'ready' : 'needs_attention', phase: null, previewUrl: outcome.previewUrl, detail, continuation: this.continuationOf(job, outcome) });
    const { sessionId, branch, worktree, saveToRepo } = job.record;
    const removable = outcome.passed && !saveToRepo;
    if (sessionId && !outcome.timedOut) {
      const report = buildReportPrompt({
        passed: outcome.passed,
        committedBranch: outcome.passed && saveToRepo ? branch : null,
        worktree: outcome.passed ? null : worktree,
        detail,
        steps: job.steps,
        previewUrl: outcome.previewUrl,
      });
      const sent = await this.deps.sessions.send(sessionId, report).then(() => true, (error) => {
        console.error('[harness] setup report was not sent', error);
        return false;
      });
      if (sent && removable) await this.deps.waitForTurn(sessionId, this.deps.now() + SETUP_REPORT_WAIT_MS);
    }
    if (removable) await this.removeWorktree(job);
  }

  private continuationOf(job: Job, outcome: Outcome): SetupContinuation | null {
    if (outcome.passed || !outcome.continuable || !job.record.sessionId || !job.record.worktree) return null;
    const { failing } = outcome;
    return {
      reason: outcome.timedOut ? 'timeout' : 'repairs',
      failing: failing ? { step: failing.step, output: tailText(failing.output, SETUP_FAILURE_TAIL_CHARS), preExisting: failing.preExisting } : null,
      sandboxKey: job.sandboxKey,
    };
  }
}
