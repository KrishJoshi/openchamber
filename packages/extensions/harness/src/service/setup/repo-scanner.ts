import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { z } from 'zod';

import {
  DEFAULT_ENV_COPY_PATHS,
  ENV_EXAMPLE_SUFFIX,
  ENV_FILE_PREFIXES,
  KNOWN_FILES,
  WORKSPACE_SCAN_ROOTS,
} from './discovery-constants.ts';

const stringMap = z.record(z.string(), z.string()).catch({});

const packageJsonSchema = z.object({
  name: z.string().optional().catch(undefined),
  packageManager: z.string().optional().catch(undefined),
  scripts: stringMap.optional(),
  dependencies: stringMap.optional(),
  devDependencies: stringMap.optional(),
});

export type PackageJsonData = z.infer<typeof packageJsonSchema>;

export type ScanDir = {
  relDir: string;
  absDir: string;
  files: Set<string>;
  packageJson: PackageJsonData | null;
  pyprojectText: string | null;
  requirementsText: string | null;
};

export const readTextSafe = (filePath: string): string | null => {
  try {
    if (!existsSync(filePath) || !statSync(filePath).isFile()) return null;
    return readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
};

export const parseJsonSafe = (raw: string): z.core.util.JSONType | null => {
  try {
    return z.json().parse(JSON.parse(raw));
  } catch {
    return null;
  }
};

const readPackageJson = (filePath: string): PackageJsonData | null => {
  const raw = readTextSafe(filePath);
  if (raw === null) return null;
  const parsed = packageJsonSchema.safeParse(parseJsonSafe(raw));
  return parsed.success ? parsed.data : null;
};

export const listDirSafe = (absDir: string): string[] => {
  try {
    return readdirSync(absDir).sort();
  } catch {
    return [];
  }
};

export const isEnvExample = (name: string): boolean => (
  name.endsWith(ENV_EXAMPLE_SUFFIX) && ENV_FILE_PREFIXES.some((prefix) => name.startsWith(prefix))
);

const listKnownFiles = (absDir: string): Set<string> => {
  const found = new Set<string>(KNOWN_FILES.filter((rel) => existsSync(path.join(absDir, rel))));
  for (const entry of listDirSafe(absDir)) {
    if (isEnvExample(entry)) found.add(entry);
  }
  return found;
};

const buildScanDir = (relDir: string, absDir: string): ScanDir => ({
  relDir,
  absDir,
  files: listKnownFiles(absDir),
  packageJson: readPackageJson(path.join(absDir, 'package.json')),
  pyprojectText: readTextSafe(path.join(absDir, 'pyproject.toml')),
  requirementsText: readTextSafe(path.join(absDir, 'requirements.txt')),
});

const isDirectory = (absPath: string): boolean => {
  try {
    return statSync(absPath).isDirectory();
  } catch {
    return false;
  }
};

export const collectScanDirs = (repoPath: string): ScanDir[] => {
  const dirs: ScanDir[] = [buildScanDir('.', repoPath)];
  for (const rootName of WORKSPACE_SCAN_ROOTS) {
    const groupPath = path.join(repoPath, rootName);
    if (!isDirectory(groupPath)) continue;
    for (const entry of listDirSafe(groupPath)) {
      if (entry.startsWith('.') || entry === 'node_modules') continue;
      const absSub = path.join(groupPath, entry);
      if (!isDirectory(absSub)) continue;
      const scanDir = buildScanDir(path.posix.join(rootName, entry), absSub);
      if (scanDir.files.size > 0 || scanDir.packageJson !== null || scanDir.pyprojectText !== null) dirs.push(scanDir);
    }
  }
  return dirs;
};

const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

const parseEnvEntries = (content: string): Map<string, string> => {
  const entries = new Map<string, string>();
  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const line = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    if (ENV_KEY.test(key)) entries.set(key, line.slice(eqIdx + 1).trim());
  }
  return entries;
};

export type EnvInspection = { envCopyPaths: string[]; missingEnvHints: string[] };

export const inspectEnvFiles = (dirs: ScanDir[], localRoot: string, repoRoot: string): EnvInspection => {
  const copyPaths = new Set<string>(DEFAULT_ENV_COPY_PATHS);
  const missingHints = new Set<string>();
  for (const dir of dirs) {
    for (const file of dir.files) {
      if (!isEnvExample(file)) continue;
      const localName = file.slice(0, -ENV_EXAMPLE_SUFFIX.length);
      const relLocal = dir.relDir === '.' ? localName : path.posix.join(dir.relDir, localName);
      copyPaths.add(relLocal);
      const exampleText = readTextSafe(path.join(dir.absDir, file));
      if (!exampleText) continue;
      const localText = readTextSafe(path.join(localRoot, relLocal)) ?? readTextSafe(path.join(repoRoot, relLocal));
      const localEntries = localText ? parseEnvEntries(localText) : new Map<string, string>();
      for (const key of parseEnvEntries(exampleText).keys()) {
        if (!localEntries.get(key)) missingHints.add(key);
      }
    }
  }
  return { envCopyPaths: [...copyPaths], missingEnvHints: [...missingHints] };
};
