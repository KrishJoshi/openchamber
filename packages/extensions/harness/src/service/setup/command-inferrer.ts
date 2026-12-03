import { existsSync } from 'node:fs';
import path from 'node:path';

import {
  EXEC_PREFIXES,
  LINT_SCRIPT_CANDIDATES,
  LOCKFILE_PACKAGE_MANAGERS,
  NPM_DEFAULT_NO_TEST_MARKER,
  type NodePackageManager,
  PACKAGE_MANAGER_FIELD_PREFIXES,
  PRISMA_SCHEMA_FILE,
  PYTHON_TESTS_DIR,
  SETUP_SCRIPT_CANDIDATES,
  TEST_SCRIPT_CANDIDATES,
  TSCONFIG_FILE,
  TYPECHECK_SCRIPT_CANDIDATES,
} from './discovery-constants.ts';
import type { ScanDir } from './repo-scanner.ts';

export type InferredCommands = {
  install: string | null;
  setup: string | null;
  typecheck: string | null;
  lint: string | null;
  test: string | null;
};

const NO_COMMANDS: InferredCommands = { install: null, setup: null, typecheck: null, lint: null, test: null };

export const detectNodePackageManager = (dirs: ScanDir[]): NodePackageManager | null => {
  for (const dir of dirs) {
    const match = LOCKFILE_PACKAGE_MANAGERS.find((entry) => dir.files.has(entry.lockfile));
    if (match) return match.pm;
  }
  for (const dir of dirs) {
    const field = dir.packageJson?.packageManager?.toLowerCase() ?? '';
    const match = PACKAGE_MANAGER_FIELD_PREFIXES.find((entry) => field.startsWith(entry.prefix));
    if (match) return match.pm;
  }
  return dirs.some((dir) => dir.packageJson !== null) ? 'npm' : null;
};

export const execPrefixFor = (pm: NodePackageManager): string => EXEC_PREFIXES[pm];

export const formatNodeScript = (pm: NodePackageManager, scriptName: string, scriptBody: string): string => {
  if (pm === 'bun' && scriptName === 'test' && scriptBody.includes('bun test')) return 'bun test';
  if (pm === 'yarn') return `yarn ${scriptName}`;
  return `${pm} run ${scriptName}`;
};

const firstScript = (scripts: Record<string, string>, candidates: readonly string[]): string | undefined => (
  candidates.find((name) => Boolean(scripts[name]))
);

const inferNodeCommands = (dirs: ScanDir[], pm: NodePackageManager): InferredCommands => {
  const root = dirs[0];
  const primary = root?.packageJson ?? dirs.find((dir) => dir.packageJson !== null)?.packageJson ?? null;
  const scripts = primary?.scripts ?? {};
  const allFiles = new Set(dirs.flatMap((dir) => [...dir.files]));
  const script = (name: string | undefined): string | null => (name ? formatNodeScript(pm, name, scripts[name] ?? '') : null);

  const typecheckKey = firstScript(scripts, TYPECHECK_SCRIPT_CANDIDATES);
  const typecheck = typecheckKey
    ? script(typecheckKey)
    : allFiles.has(TSCONFIG_FILE) ? `${execPrefixFor(pm)} tsc --noEmit` : null;
  const testKey = TEST_SCRIPT_CANDIDATES.find((name) => {
    const body = scripts[name];
    return body !== undefined && body.length > 0 && !body.includes(NPM_DEFAULT_NO_TEST_MARKER);
  });
  const setupSteps = SETUP_SCRIPT_CANDIDATES.filter((name) => Boolean(scripts[name])).map((name) => formatNodeScript(pm, name, scripts[name] ?? ''));
  if (allFiles.has(PRISMA_SCHEMA_FILE) && !setupSteps.some((step) => step.includes('prisma'))) {
    setupSteps.push(`${execPrefixFor(pm)} prisma generate`);
  }
  return {
    install: `${pm} install`,
    setup: setupSteps.length > 0 ? setupSteps.join(' && ') : null,
    typecheck,
    lint: script(firstScript(scripts, LINT_SCRIPT_CANDIDATES)),
    test: script(testKey),
  };
};

const pythonInstall = (allFiles: Set<string>, isUv: boolean, isPoetry: boolean): string => {
  if (isUv) return 'uv sync';
  if (isPoetry) return 'poetry install';
  return allFiles.has('pyproject.toml') ? 'pip install -e .' : 'pip install -r requirements.txt';
};

const inferPythonCommands = (dirs: ScanDir[], allFiles: Set<string>): InferredCommands => {
  const pyText = dirs.map((dir) => `${dir.pyprojectText ?? ''}\n${dir.requirementsText ?? ''}`).join('\n').toLowerCase();
  const isUv = allFiles.has('uv.lock') || pyText.includes('[tool.uv]');
  const isPoetry = allFiles.has('poetry.lock') || pyText.includes('[tool.poetry]');
  const prefix = isUv ? 'uv run ' : isPoetry ? 'poetry run ' : '';
  const hasTestsDir = existsSync(path.join(dirs[0]?.absDir ?? '', PYTHON_TESTS_DIR));
  const typecheck = pyText.includes('mypy') ? `${prefix}mypy .` : pyText.includes('pyright') ? `${prefix}pyright` : null;
  return {
    install: pythonInstall(allFiles, isUv, isPoetry),
    setup: null,
    typecheck,
    lint: pyText.includes('ruff') ? `${prefix}ruff check .` : null,
    test: pyText.includes('pytest') || hasTestsDir ? `${prefix}pytest` : null,
  };
};

export const inferCommands = (dirs: ScanDir[], pm: NodePackageManager | null): InferredCommands => {
  if (pm) return inferNodeCommands(dirs, pm);
  const allFiles = new Set(dirs.flatMap((dir) => [...dir.files]));
  if (allFiles.has('pyproject.toml') || allFiles.has('requirements.txt')) return inferPythonCommands(dirs, allFiles);
  if (allFiles.has('Cargo.toml')) return { install: null, setup: null, typecheck: 'cargo check', lint: 'cargo clippy', test: 'cargo test' };
  if (allFiles.has('go.mod')) return { install: 'go mod download', setup: null, typecheck: 'go vet ./...', lint: null, test: 'go test ./...' };
  return NO_COMMANDS;
};
