import path from 'node:path';

import { z } from 'zod';

import {
  DEFAULT_NODE_MAJOR,
  DOCKERFILE_FILE,
  DOCKERFILE_NODE_PATTERNS,
  HYPHEN_RANGE_PATTERN,
  LTS_ALIAS_PREFIX,
  MAX_SUPPORTED_NODE_MAJOR,
  MIN_SUPPORTED_NODE_MAJOR,
  NODE_LTS_CODENAMES,
  NODE_VERSION_FILE,
  NVMRC_FILE,
  PACKAGE_JSON_FILE,
  RANGE_COMPARATOR_PATTERN,
  SPACED_OPERATOR_PATTERN,
  TOOL_VERSIONS_FILE,
  TOOL_VERSIONS_NODE_NAMES,
  VERSION_MAJOR_PATTERN,
  VERSION_WILDCARDS,
} from './node-version-constants.ts';
import { parseJsonSafe, readTextSafe } from './repo-scanner.ts';

export type NodeVersion = { major: number; source: string | null };

const enginesSchema = z.object({
  engines: z.object({ node: z.string().optional().catch(undefined) }).optional().catch(undefined),
});

const comparatorLowerBound = (token: string): number | null => {
  const match = RANGE_COMPARATOR_PATTERN.exec(token);
  if (!match) return null;
  const [, operator = '', version = ''] = match;
  const parts = VERSION_MAJOR_PATTERN.exec(version);
  if (!parts?.[1]) return null;
  const major = Number(parts[1]);
  if (operator === '<' || operator === '<=') return null;
  const minor = parts[2];
  if (operator === '>') return minor === undefined || VERSION_WILDCARDS.has(minor) ? major + 1 : major;
  return major;
};

const alternativeLowerBound = (alternative: string): number | null => {
  const hyphen = HYPHEN_RANGE_PATTERN.exec(alternative);
  if (hyphen?.[1]) return comparatorLowerBound(hyphen[1]);
  const tokens = alternative.replace(SPACED_OPERATOR_PATTERN, '$1').split(/\s+/).filter(Boolean);
  const bounds = tokens.map(comparatorLowerBound).filter((bound): bound is number => bound !== null);
  return bounds.length > 0 ? Math.max(...bounds) : null;
};

export const minimumNodeMajor = (range: string): number | null => {
  const text = range.trim().toLowerCase();
  if (text.startsWith(LTS_ALIAS_PREFIX)) return NODE_LTS_CODENAMES[text.slice(LTS_ALIAS_PREFIX.length)] ?? null;
  const bounds = text.split('||').map((alternative) => alternativeLowerBound(alternative.trim()))
    .filter((bound): bound is number => bound !== null);
  return bounds.length > 0 ? Math.min(...bounds) : null;
};

const firstLine = (text: string): string => text.split('\n').map((line) => line.trim()).find(Boolean) ?? '';

const fromVersionFile = (text: string): number | null => minimumNodeMajor(firstLine(text));

const fromToolVersions = (text: string): number | null => {
  for (const line of text.split('\n')) {
    const [name, version] = line.trim().split(/\s+/);
    if (name && version && TOOL_VERSIONS_NODE_NAMES.includes(name)) return minimumNodeMajor(version);
  }
  return null;
};

const fromPackageJson = (text: string): number | null => {
  const parsed = enginesSchema.safeParse(parseJsonSafe(text));
  const range = parsed.success ? parsed.data.engines?.node : undefined;
  return range ? minimumNodeMajor(range) : null;
};

const fromDockerfile = (text: string): number | null => {
  for (const pattern of DOCKERFILE_NODE_PATTERNS) {
    const major = pattern.exec(text)?.[1];
    if (major) return Number(major);
  }
  return null;
};

const SOURCES: ReadonlyArray<{ file: string; parse: (text: string) => number | null }> = [
  { file: NVMRC_FILE, parse: fromVersionFile },
  { file: NODE_VERSION_FILE, parse: fromVersionFile },
  { file: TOOL_VERSIONS_FILE, parse: fromToolVersions },
  { file: PACKAGE_JSON_FILE, parse: fromPackageJson },
  { file: DOCKERFILE_FILE, parse: fromDockerfile },
];

const clampMajor = (major: number): number => Math.min(MAX_SUPPORTED_NODE_MAJOR, Math.max(MIN_SUPPORTED_NODE_MAJOR, major));

export const detectNodeMajor = (repoPath: string, appDir: string): NodeVersion => {
  const dirs = [...new Set([appDir, '.'])];
  for (const dir of dirs) {
    for (const source of SOURCES) {
      const relPath = path.posix.join(dir, source.file);
      const text = readTextSafe(path.join(repoPath, relPath));
      const major = text === null ? null : source.parse(text);
      if (major !== null && Number.isFinite(major)) return { major: clampMajor(major), source: relPath };
    }
  }
  return { major: DEFAULT_NODE_MAJOR, source: null };
};
