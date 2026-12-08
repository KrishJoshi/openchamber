import { SERVICE_INSTRUCTIONS_MAX } from '@openchamber/sdk';

import { MS_PER_MINUTE, PREVIEW_IDLE_STOP_MS, PREVIEW_INSTRUCTIONS_LOG_TAIL } from './constants.ts';
import { buildComposeArgs, downArgs, logsArgs, upArgs } from './kiri-compose.ts';
import type { StackPlan } from './kiri-stacks.ts';

const SHELL_SAFE = /^[\w@%+=:,./-]+$/;

export const shellQuote = (value: string): string => (SHELL_SAFE.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`);

const commandLine = (bin: string, args: string[]): string => [bin, ...args].map(shellQuote).join(' ');

const storedSetupNote = (composeFile: string): string => (
  `The preview setup is stored in Harness, not committed to this repository; its compose file is ${composeFile}. Do not copy it or other .harness files into the repo unless the user asks.`
);

export const buildPreviewInstructions = (plan: StackPlan, kiriBin: string): string => {
  const service = plan.spec.preview.service;
  const compose = (sub: string[]): string => `  ${commandLine(kiriBin, buildComposeArgs(plan.target, sub))}`;
  const exports = Object.entries(plan.env).map(([name, value]) => `${name}=${shellQuote(value)}`).join(' ');
  const idleMinutes = Math.round(PREVIEW_IDLE_STOP_MS / MS_PER_MINUTE);
  const text = [
    '## Harness preview for this worktree',
    `Preview URL: ${plan.url}`,
    `This worktree runs its own kiri (Docker-compatible) compose stack \`${plan.projectName}\`, service \`${service}\`, isolated from other worktrees of this project. Harness starts it on the first turn and stops it after ${idleMinutes} idle minutes.`,
    plan.spec.source === 'stored' ? storedSetupNote(plan.target.composeFiles[0] ?? '') : '',
    'To manage it, run from this worktree with these variables set (the compose file interpolates them):',
    `  export ${exports}`,
    'Start or rebuild:',
    compose(upArgs()),
    'Logs:',
    compose(logsArgs(service, PREVIEW_INSTRUCTIONS_LOG_TAIL)),
    'Status:',
    compose(['ps']),
    'Stop:',
    compose(downArgs(false)),
    'You may restart the stack (stop, then start) after changing the compose file, dependencies or env. Do not add `-v` to down unless you mean to delete its data, and never touch other `harness-*` stacks.',
  ].filter(Boolean).join('\n');
  return text.length <= SERVICE_INSTRUCTIONS_MAX ? text : text.slice(0, SERVICE_INSTRUCTIONS_MAX);
};
