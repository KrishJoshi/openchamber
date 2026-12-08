import { HARNESS_MANIFEST_RELPATH } from '../../shared/manifest-constants.ts';
import type { HarnessManifest } from '../../shared/manifest.ts';
import type { SetupStepResult } from '../../shared/setup-protocol.ts';
import { SHARED_COMPOSE_RELPATH } from './compose-constants.ts';
import { KIRI_PROJECT_PREFIX, PROJECT_CONFIG_RELPATH, SETUP_FAILURE_TAIL_CHARS, SETUP_JSON_INDENT } from './constants.ts';
import { tailText } from './shell.ts';
import type { ValidationStep } from './setup-validator.ts';

export type PreviewSandbox = { key: string; projectKey: string; domain: string };

export type SetupPromptInput = {
  projectName: string;
  branch: string;
  manifest: HarnessManifest;
  files: string[];
  notes: string[];
  missingEnvHints: string[];
  sandbox: PreviewSandbox | null;
};

const CONTRACT = `## What the files mean
- \`${HARNESS_MANIFEST_RELPATH}\` holds only \`preview\` and \`database\`.
  - \`preview\`: null when there is nothing to preview. Otherwise \`compose\` (repo-relative compose file), \`service\` (the compose service whose kiri URL is the preview), \`port\` (container port it listens on), \`healthPath\`, \`readyTimeoutMs\`.
  - \`database\`: null, or \`{ kind, isolation: "task" | "project", service, dataPath, migrate }\`. Keep the \`isolation\` value you were given.
- \`${PROJECT_CONFIG_RELPATH}\` is OpenChamber's repository config (version 1):
  - \`setupWorktree\`: shell commands run inside every new worktree, in order (env copy/stub, install, setup). \`$ROOT_PROJECT_PATH\` is the main checkout.
  - \`projectActions\`: \`{ id, name, command, icon }\`. Harness runs the actions with ids \`typecheck\`, \`lint\` and \`test\` as checks; \`harness-preview\` starts the kiri stack by hand. Keep those ids.
  - \`teardownWorktree\`: commands run before a worktree is removed.

## Preview contract (.harness/compose.yaml)
- Harness runs \`kiri compose -p harness-<key> -f .harness/compose.yaml --project-directory <worktree> up -d --wait\`, so \`.:/workspace\` mounts the worktree.
- The preview service must listen on \`0.0.0.0:<preview.port>\` inside the container. Do NOT add host \`ports:\` — kiri routes \`http://<service>.harness-<key>.<kiri domain>\` to the container.
- Never use host-built dependencies inside the container: keep \`node_modules\` (or equivalents) on a named volume and install on container start.
- Node and Bun projects use \`node:<major>-bookworm\`, with the major the repo pins (the draft already picked it; keep it unless the app needs another). Bun projects add \`command -v bun >/dev/null || npm install -g --silent bun@1\` before install; \`oven/bun\` breaks vite, wrangler and workerd.
- \`HARNESS_PROJECT_NAME\`, \`HARNESS_PREVIEW_HOST\`, \`HARNESS_KIRI_DOMAIN\` and \`HARNESS_PROJECT_KEY\` are set as compose interpolation variables for allowed hosts and base URLs.`;

const RULES = `## Rules
- You have full permissions: install packages, run the checks, start containers, read logs, look things up. Debug like an engineer — reproduce, read the real error, fix, re-run.
- Verify every setupWorktree command and check action actually works in this worktree and fix the ones that don't. Prefer config/compose-only changes; only edit app code when the compose file can't satisfy the contract, and keep app edits minimal.
- Never deploy, push, or touch remote infrastructure. Do not commit — Harness stores the validated setup for you.
- Don't reply until you've seen it work yourself. Tear down everything you started (\`down -v\`) before replying; Harness re-validates from scratch.
- When you are done, reply with a short summary of what you changed and why.`;

const previewSection = (sandbox: PreviewSandbox, manifest: HarnessManifest): string | null => {
  const preview = manifest.preview;
  if (!preview) return null;
  const projectName = `${KIRI_PROJECT_PREFIX}${sandbox.key}`;
  const host = `${preview.service}.${projectName}.${sandbox.domain}`;
  const env = `HARNESS_ASK_KEY=${sandbox.key} HARNESS_PREVIEW_HOST=${host} HARNESS_PROJECT_NAME=${projectName} HARNESS_PROJECT_KEY=${sandbox.projectKey} HARNESS_KIRI_DOMAIN=${sandbox.domain}`;
  const kc = `${env} kiri compose -p ${projectName} -f ${preview.compose} --project-directory .`;
  const lines = [
    '## Run the preview yourself',
    '`kiri` (Docker-compatible) is on your PATH. This is the exact stack Harness validates — iterate on it until the URL answers:',
    '```sh',
    `${kc} pull            # first run downloads images; can take minutes`,
    `${kc} up -d --wait`,
    `${kc} ps`,
    `${kc} logs --no-color --tail 100 ${preview.service}`,
    `curl -sS -o /dev/null -w '%{http_code}\\n' http://${host}${preview.healthPath}`,
    `${kc} down -v          # when done`,
    '```',
    '`kiri exec`, `kiri run --rm <image> <cmd>` and `kiri build` work like docker for quick experiments.',
  ];
  if (manifest.database?.isolation === 'project') {
    const shared = `${KIRI_PROJECT_PREFIX}${sandbox.projectKey}-shared`;
    lines.push(`The database is shared per project in \`${SHARED_COMPOSE_RELPATH}\`. Bring it up with \`HARNESS_PROJECT_KEY=${sandbox.projectKey} kiri compose -p ${shared} -f ${SHARED_COMPOSE_RELPATH} --project-directory . up -d --wait\`; at validation Harness joins the app to its network and starts a second app stack against it. Testing without it is fine as long as the app boots. Tear it down with \`down -v\` too.`);
  }
  return lines.join('\n');
};

export const buildSetupPrompt = (input: SetupPromptInput): string => {
  const files = input.files.map((file) => `\`${file}\``).join(', ');
  const sections = [
    `You are preparing **${input.projectName}** for Harness previews, in a git worktree on branch \`${input.branch}\`. A deterministic draft has already been written to ${files}. Review it, fix what's wrong, and make setupWorktree → checks → preview work.`,
    CONTRACT,
    `## Draft ${HARNESS_MANIFEST_RELPATH}\n\`\`\`json\n${JSON.stringify(input.manifest, null, SETUP_JSON_INDENT)}\n\`\`\``,
  ];
  if (input.notes.length > 0) sections.push(`## Discovery notes\n${input.notes.map((note) => `- ${note}`).join('\n')}`);
  if (input.missingEnvHints.length > 0) {
    sections.push(`## Missing env keys\nThese keys appear in example env files but have no local value: ${input.missingEnvHints.join(', ')}. Stub safe local defaults where the app needs them to boot; never invent real secrets.`);
  }
  const preview = input.sandbox ? previewSection(input.sandbox, input.manifest) : null;
  if (preview) sections.push(preview);
  sections.push(RULES);
  return sections.join('\n\n');
};

export const buildRepairPrompt = (failing: ValidationStep, attempt: number, maxAttempts: number): string => [
  `Harness validation failed at the **${failing.step}** step (repair attempt ${attempt} of ${maxAttempts}).`,
  `\`\`\`\n${tailText(failing.output, SETUP_FAILURE_TAIL_CHARS)}\n\`\`\``,
  'Reproduce it yourself (run the same command, or bring the preview stack up and read its logs), fix the cause in the config, compose file, or (only if unavoidable) the app, confirm it works, tear down what you started, then reply with a short summary. Validation re-runs automatically after your reply.',
  failing.preExisting.length > 0 ? `These checks already fail on the project root and can be ignored: ${failing.preExisting.join(', ')}.` : '',
].filter(Boolean).join('\n\n');

export const buildContinuePrompt = (failing: Pick<ValidationStep, 'step' | 'output' | 'preExisting'> | null): string => {
  if (!failing) return 'Continue where you left off. Harness will validate when you reply; tear down what you started before replying, then reply with a short summary.';
  return [
    `Continue where you left off. Harness validation last failed at the **${failing.step}** step:`,
    `\`\`\`\n${tailText(failing.output, SETUP_FAILURE_TAIL_CHARS)}\n\`\`\``,
    'Fix the cause, confirm it works, tear down what you started, then reply with a short summary. Harness validates when you reply.',
    failing.preExisting.length > 0 ? `These checks already fail on the project root and can be ignored: ${failing.preExisting.join(', ')}.` : '',
  ].filter(Boolean).join('\n\n');
};

export type ReportPromptInput = {
  passed: boolean;
  committedBranch: string | null;
  worktree: string | null;
  detail: string | null;
  steps: SetupStepResult[];
  previewUrl: string | null;
};

const blockArgs = (input: ReportPromptInput): string => {
  const steps = input.steps.map(({ step, passed, summary }) => ({ step, passed, summary }));
  return `${JSON.stringify(JSON.stringify(steps))}, ${JSON.stringify(input.previewUrl ?? '')}`;
};

const reportOpening = (input: ReportPromptInput): string => {
  if (!input.passed) {
    const where = input.worktree ? ` Whatever was written is left in the setup worktree \`${input.worktree}\` so the user can inspect or continue it.` : '';
    return `Harness validation did not pass: ${input.detail ?? 'see the steps below'}.${where}`;
  }
  const stored = 'Harness validated the setup independently and it passed. Harness stored it for this project, so every worktree can now run the preview without committing anything; its commands went into the user\'s OpenChamber project settings.';
  return input.committedBranch
    ? `${stored} It is also committed on branch \`${input.committedBranch}\`; the user opens the pull request from OpenChamber.`
    : `${stored} This setup worktree is removed after your reply; the user can still save the setup to the repository from the Harness panel.`;
};

export const buildReportPrompt = (input: ReportPromptInput): string => [
  reportOpening(input),
  'Do not change any files or run anything now. Reply once: two or three sentences summarising what the setup does and anything the user should know, then this block exactly as written:',
  `\`\`\`openui-lang\nroot = Stack([report])\nreport = HarnessSetupReport(${blockArgs(input)})\n\`\`\``,
].join('\n\n');
