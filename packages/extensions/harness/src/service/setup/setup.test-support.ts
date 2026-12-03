import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

const tempDirs: string[] = [];

export const tempDir = (prefix: string): string => {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

export const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

export const createRepo = (files: Record<string, string>, withGit = false): string => {
  const dir = tempDir('harness-setup-');
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  if (withGit) {
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, 'config', 'user.email', 't@t');
    git(dir, 'config', 'user.name', 't');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'init', '--allow-empty');
  }
  return dir;
};

export const cleanupRepos = (): void => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
};

export type PackageFixture = {
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  packageManager?: string;
};

export const pkg = (data: PackageFixture): string => JSON.stringify(data);

const composeDocSchema = z.object({
  services: z.record(z.string(), z.record(z.string(), z.json())),
  volumes: z.record(z.string(), z.json()).optional(),
  networks: z.record(z.string(), z.object({ name: z.string().optional() })).optional(),
});

export type ComposeDoc = z.infer<typeof composeDocSchema>;

export const parseCompose = (yaml: string | undefined): ComposeDoc => {
  if (yaml === undefined) throw new Error('compose file missing');
  return composeDocSchema.parse(parseYaml(yaml));
};
