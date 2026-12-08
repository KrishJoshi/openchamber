import type { Tone } from '@openchamber/sdk/ui';

export const setupMessagesEn = {
  'setup.heading': 'Project setup',
  'setup.noProject': 'Open a project to set it up for Harness.',
  'setup.status.none': 'Not set up',
  'setup.status.pending': 'Setting up…',
  'setup.status.ready': 'Ready',
  'setup.status.needs_attention': 'Needs attention',
  'setup.start': 'Set up with Harness',
  'setup.rerun': 'Re-run setup',
  'setup.continue': 'Continue setup',
  'setup.openSession': 'Open session',
  'setup.branch': 'Branch: {branch}',
  'setup.repairs': 'Repair attempts: {count}',
  'setup.preview': 'Preview verified at [{url}]({url})',
  'setup.pr': 'Setup is committed on {branch}. Open a pull request for that branch from OpenChamber\'s Git panel.',
  'setup.stored': 'Setup stored in Harness (not committed)',
  'setup.stored.detail': 'Saved {date}. Every worktree of this project uses it for previews; its commands live in your OpenChamber project settings.',
  'setup.stored.imported': 'Imported from {branch} on {date}.',
  'setup.stored.inRepo': 'Also committed on {branch}. Open a pull request for that branch from OpenChamber\'s Git panel.',
  'setup.saveToRepo': 'Save to repo',
  'setup.forget': 'Forget stored setup',
  'setup.actionFailed': 'That did not work',
  'setup.db.question': 'This project uses {kind}. One database per task, or one shared per project?',
  'setup.db.task': 'One per task (recommended)',
  'setup.db.project': 'One shared per project',
  'setup.command.started': 'Harness setup started. Follow it in the Harness panel.',
  'setup.command.busy': 'Harness setup is already running for this project.',
  'setup.command.choose': 'Choose a database isolation in the Harness panel to start setup.',
  'setup.command.noProject': 'Open a project first.',
  'setup.step.passed': 'passed',
  'setup.step.failed': 'failed',
  'setup.step.skipped': 'skipped',
  'setup.report.title': 'Harness setup',
  'setup.report.empty': 'No setup steps reported.',
  'setup.report.open': 'Open preview',
};

export type SetupMessageKey = keyof typeof setupMessagesEn;
export type SetupTranslate = (key: SetupMessageKey, values?: Record<string, string>) => string;

export const createSetupTranslator = (): SetupTranslate => (key, values = {}) => (
  setupMessagesEn[key].replace(/\{(\w+)\}/g, (match, name: string) => values[name] ?? match)
);

export type StepBadge = { label: string; tone: Tone };
