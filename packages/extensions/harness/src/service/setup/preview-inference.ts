import { existsSync } from 'node:fs';
import path from 'node:path';

import { detectNodePackageManager, execPrefixFor, formatNodeScript, inferCommands } from './command-inferrer.ts';
import type { ComposeRuntime } from './compose-constants.ts';
import { LOCKFILE_PACKAGE_MANAGERS, NODE_WEB_DEPENDENCIES, type NodePackageManager } from './discovery-constants.ts';
import {
  ASGI_APP_ASSIGNMENT_PATTERN,
  type CliFramework,
  DEV_SCRIPT_NAME,
  FRAMEWORK_CLI_COMMANDS,
  FRAMEWORK_PREVIEW_PORTS,
  FRAMEWORK_RANK,
  NEXT_CONFIG_FILES,
  PLAIN_VITE_DEV_SCRIPTS,
  PREFERRED_APP_DIR_NAMES,
  PREVIEW_BIND_HOST,
  PREVIEW_FLAGS,
  type PreviewFramework,
  PYTHON_APP_MODULE_CANDIDATES,
  PYTHON_ASGI_DEPENDENCIES,
  PYTHON_RUN_PREFIXES,
  SCRIPT_ARG_SEPARATOR,
  VITE_CONFIG_FILES,
  VITE_SCRIPT_PATTERN,
  WRANGLER_CONFIG_FILES,
} from './draft-constants.ts';
import { collectScanDirs, readTextSafe, type ScanDir } from './repo-scanner.ts';

export type PreviewTarget = {
  framework: PreviewFramework;
  runtime: ComposeRuntime;
  appDir: string;
  installDir: string;
  installCommand: string | null;
  devCommand: string;
  port: number;
  packageManager: NodePackageManager | null;
  notes: string[];
};

export type PreviewInference = {
  target: PreviewTarget | null;
  otherServices: Array<{ dir: string; framework: PreviewFramework }>;
  notes: string[];
};

type Candidate = Omit<PreviewTarget, 'appDir'>;
type DirResult = { candidate: Candidate | null; notes: string[] };
type Found = { dir: ScanDir; candidate: Candidate };

const dirHasAny = (dir: ScanDir, files: readonly string[]): boolean => files.some((file) => existsSync(path.join(dir.absDir, file)));

const nodeFramework = (dir: ScanDir, deps: Set<string>): CliFramework | null => {
  const scripts = Object.values(dir.packageJson?.scripts ?? {});
  if (dirHasAny(dir, VITE_CONFIG_FILES) || scripts.some((script) => VITE_SCRIPT_PATTERN.test(script))) return 'vite';
  if (deps.has('next') || dirHasAny(dir, NEXT_CONFIG_FILES)) return 'next';
  if (deps.has('wrangler') || dirHasAny(dir, WRANGLER_CONFIG_FILES)) return 'wrangler';
  return null;
};

const nodeInstall = (dir: ScanDir, pm: NodePackageManager, rootInstall: string | null) => {
  const ownLockfile = LOCKFILE_PACKAGE_MANAGERS.some((entry) => dir.files.has(entry.lockfile));
  if (dir.relDir !== '.' && ownLockfile) return { installDir: dir.relDir, installCommand: `${pm} install` };
  return { installDir: '.', installCommand: rootInstall ?? `${pm} install` };
};

const viteCommand = (pm: NodePackageManager, devScript: string, port: number) => {
  if (PLAIN_VITE_DEV_SCRIPTS.includes(devScript)) {
    return {
      command: `${formatNodeScript(pm, DEV_SCRIPT_NAME, devScript)}${SCRIPT_ARG_SEPARATOR[pm]} ${PREVIEW_FLAGS.vite(port)}`,
      note: `Detected vite (${pm}); forwarding host/port flags to the "${devScript}" dev script.`,
    };
  }
  const reason = devScript ? `dev script "${devScript}" is not plain vite` : 'no dev script found';
  return {
    command: `${execPrefixFor(pm)} ${FRAMEWORK_CLI_COMMANDS.vite} ${PREVIEW_FLAGS.vite(port)}`,
    note: `Detected vite (${pm}) but ${reason}; invoking vite directly. Verify this matches how the app is normally served.`,
  };
};

const inferNodeDir = (dir: ScanDir, root: ScanDir, rootInstall: string | null): DirResult => {
  const pkg = dir.packageJson;
  const pm = detectNodePackageManager(dir === root ? [dir] : [dir, root]) ?? 'npm';
  const deps = new Set([...Object.keys(pkg?.dependencies ?? {}), ...Object.keys(pkg?.devDependencies ?? {})]);
  const devScript = pkg?.scripts?.[DEV_SCRIPT_NAME]?.trim() ?? '';
  const runtime: ComposeRuntime = pm === 'bun' ? 'bun' : 'node';
  const base = { runtime, packageManager: pm, ...nodeInstall(dir, pm, rootInstall) };
  const framework = nodeFramework(dir, deps);

  if (framework === 'vite') {
    const port = FRAMEWORK_PREVIEW_PORTS.vite;
    const vite = viteCommand(pm, devScript, port);
    return { candidate: { ...base, framework, port, devCommand: vite.command, notes: [vite.note] }, notes: [] };
  }
  if (framework) {
    const port = FRAMEWORK_PREVIEW_PORTS[framework];
    const devCommand = `${execPrefixFor(pm)} ${FRAMEWORK_CLI_COMMANDS[framework]} ${PREVIEW_FLAGS[framework](port)}`;
    return { candidate: { ...base, framework, port, devCommand, notes: [`Detected ${framework} (${pm}).`] }, notes: [] };
  }
  if (!devScript) return { candidate: null, notes: [] };
  if (!NODE_WEB_DEPENDENCIES.some((dep) => deps.has(dep))) {
    return { candidate: null, notes: [`Found dev script "${devScript}" in ${dir.relDir} but no web framework dependency; not used for the preview.`] };
  }
  const port = FRAMEWORK_PREVIEW_PORTS.node;
  return {
    candidate: {
      ...base,
      framework: 'node',
      port,
      devCommand: formatNodeScript(pm, DEV_SCRIPT_NAME, devScript),
      notes: [`No known framework CLI in ${dir.relDir}; using the "${devScript}" dev script with PORT=${port} HOST=${PREVIEW_BIND_HOST}. The server must honour them (fix the compose command or the app if it doesn't).`],
    },
    notes: [],
  };
};

const inferPythonDir = (dir: ScanDir, rootInstall: string | null): DirResult => {
  const depsText = `${dir.pyprojectText ?? ''}\n${dir.requirementsText ?? ''}`.toLowerCase();
  if (!PYTHON_ASGI_DEPENDENCIES.some((dep) => depsText.includes(dep))) return { candidate: null, notes: [] };
  const module = PYTHON_APP_MODULE_CANDIDATES.find((entry) => {
    const source = readTextSafe(path.join(dir.absDir, entry.file));
    return source !== null && ASGI_APP_ASSIGNMENT_PATTERN.test(source);
  });
  if (!module) {
    return { candidate: null, notes: [`Detected an ASGI stack (fastapi/uvicorn) in ${dir.relDir} but could not find the app module; add a uvicorn command bound to ${PREVIEW_BIND_HOST}.`] };
  }
  const installCommand = dir.relDir === '.' ? rootInstall : inferCommands([dir], null).install;
  const runPrefix = PYTHON_RUN_PREFIXES.find((entry) => installCommand?.startsWith(entry.installPrefix))?.runPrefix ?? '';
  const port = FRAMEWORK_PREVIEW_PORTS.python;
  return {
    candidate: {
      framework: 'python',
      runtime: 'python',
      packageManager: null,
      installDir: dir.relDir,
      installCommand,
      port,
      devCommand: `${runPrefix}uvicorn ${module.module}:app --host ${PREVIEW_BIND_HOST} --port ${port}`,
      notes: [`Detected ASGI app at ${path.posix.join(dir.relDir, module.file)}.`],
    },
    notes: [],
  };
};

const inferDir = (dir: ScanDir, root: ScanDir, rootInstall: string | null): DirResult => (
  dir.packageJson ? inferNodeDir(dir, root, rootInstall) : inferPythonDir(dir, rootInstall)
);

const dirPreference = (dir: ScanDir): number => {
  if (dir.relDir === '.') return -1;
  const index = PREFERRED_APP_DIR_NAMES.indexOf(path.posix.basename(dir.relDir));
  return index === -1 ? PREFERRED_APP_DIR_NAMES.length : index;
};

const compareCandidates = (a: Found, b: Found): number => {
  const byRank = FRAMEWORK_RANK[a.candidate.framework] - FRAMEWORK_RANK[b.candidate.framework];
  return byRank !== 0 ? byRank : dirPreference(a.dir) - dirPreference(b.dir);
};

export const inferPreview = (repoPath: string, rootInstall: string | null): PreviewInference => {
  const dirs = collectScanDirs(repoPath);
  const root = dirs[0];
  if (!root) return { target: null, otherServices: [], notes: [] };
  const found: Found[] = [];
  const looseNotes: string[] = [];
  for (const dir of dirs) {
    const result = inferDir(dir, root, rootInstall);
    if (result.candidate) found.push({ dir, candidate: result.candidate });
    looseNotes.push(...result.notes);
  }
  const [first, ...rest] = found;
  if (!first) return { target: null, otherServices: [], notes: looseNotes };
  const primary = rest.reduce((best, entry) => (compareCandidates(entry, best) < 0 ? entry : best), first);
  return {
    target: { ...primary.candidate, appDir: primary.dir.relDir },
    otherServices: found.filter((entry) => entry !== primary).map((entry) => ({ dir: entry.dir.relDir, framework: entry.candidate.framework })),
    notes: [],
  };
};
