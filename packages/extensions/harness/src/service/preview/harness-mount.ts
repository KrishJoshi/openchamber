import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { z } from 'zod';

import { HARNESS_DIR_RELPATH } from '../stored-setup/constants.ts';
import { COMPOSE_CONFIG_JSON_ARGS, HARNESS_MOUNT_FILE_NAME } from './constants.ts';
import type { ExecOptions, ExecOutput } from './exec.ts';
import { buildComposeArgs, execFailureText, type ComposeTarget } from './kiri-compose.ts';

const composeConfigSchema = z.object({
  services: z.record(z.string(), z.object({
    volumes: z.array(z.object({ type: z.string(), source: z.string().optional(), target: z.string() }).loose()).optional(),
  }).loose()),
}).loose();

export type ComposeConfig = z.infer<typeof composeConfigSchema>;

const yamlScalar = (value: string): string => JSON.stringify(value);

export const buildHarnessMountOverride = (config: ComposeConfig, projectDirectory: string, harnessDir: string): string | null => {
  const lines: string[] = [];
  for (const [service, definition] of Object.entries(config.services)) {
    const targets = (definition.volumes ?? [])
      .filter((volume) => volume.type === 'bind' && volume.source === projectDirectory)
      .map((volume) => path.posix.join(volume.target, HARNESS_DIR_RELPATH));
    if (targets.length === 0) continue;
    lines.push(`  ${yamlScalar(service)}:`, '    volumes:');
    for (const target of targets) {
      lines.push('      - type: bind', `        source: ${yamlScalar(harnessDir)}`, `        target: ${yamlScalar(target)}`, '        read_only: true');
    }
  }
  return lines.length > 0 ? ['services:', ...lines, ''].join('\n') : null;
};

export type HarnessMountInput = {
  target: ComposeTarget;
  previewDir: string;
  harnessDir: string;
  options: ExecOptions;
};

export type HarnessMountResult = { path: string | null; error: string | null };

export const harnessMountPath = (previewDir: string): string => path.join(previewDir, HARNESS_MOUNT_FILE_NAME);

export const writeHarnessMount = async (
  run: (args: string[], options: ExecOptions) => Promise<ExecOutput>,
  input: HarnessMountInput,
): Promise<HarnessMountResult> => {
  const mountPath = harnessMountPath(input.previewDir);
  const base = { ...input.target, composeFiles: input.target.composeFiles.filter((file) => file !== mountPath) };
  const result = await run(buildComposeArgs(base, [...COMPOSE_CONFIG_JSON_ARGS]), input.options);
  if (result.exitCode !== 0) return { path: null, error: `Reading the compose config failed: ${execFailureText(result)}` };
  let config: ComposeConfig;
  try {
    config = composeConfigSchema.parse(JSON.parse(result.stdout));
  } catch (error) {
    return { path: null, error: `The compose config did not parse: ${error instanceof Error ? error.message : String(error)}` };
  }
  const override = buildHarnessMountOverride(config, input.target.projectDirectory, input.harnessDir);
  if (!override) return { path: null, error: null };
  await mkdir(input.previewDir, { recursive: true });
  await writeFile(mountPath, override, 'utf8');
  return { path: mountPath, error: null };
};
