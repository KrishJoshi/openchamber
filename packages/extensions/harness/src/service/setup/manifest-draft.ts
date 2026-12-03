import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';

import { DEFAULT_PREVIEW_HEALTH_PATH, DEFAULT_PREVIEW_SERVICE, HARNESS_MANIFEST_RELPATH, HARNESS_MANIFEST_VERSION, DEFAULT_PREVIEW_COMPOSE_RELPATH } from '../../shared/manifest-constants.ts';
import { type DatabaseIsolation, type HarnessManifest, harnessManifestSchema } from '../../shared/manifest.ts';
import { draftAppEnv } from './app-env.ts';
import { detectNodePackageManager, inferCommands, type InferredCommands } from './command-inferrer.ts';
import { isContainerDatabaseKind, kiriServiceUrl, nodeRuntimeImage, SHARED_COMPOSE_RELPATH } from './compose-constants.ts';
import { draftComposeFiles } from './compose-draft.ts';
import { PROJECT_CONFIG_RELPATH, SETUP_JSON_INDENT } from './constants.ts';
import { type DetectedDatabase, detectDatabase } from './database-detect.ts';
import { ENV_EXAMPLE_SUFFIX } from './discovery-constants.ts';
import { MAX_LISTED_SERVICES } from './draft-constants.ts';
import { DEFAULT_NODE_MAJOR } from './node-version-constants.ts';
import { detectNodeMajor } from './node-version.ts';
import { inferPreview, type PreviewInference, type PreviewTarget } from './preview-inference.ts';
import { draftProjectConfig, mergeProjectConfig, parseProjectConfig } from './project-config.ts';
import { readExistingCompose } from './repo-probes.ts';
import { collectScanDirs, inspectEnvFiles, listDirSafe, readTextSafe } from './repo-scanner.ts';

export type SetupDraftInput = {
  repoPath: string;
  projectRoot: string;
  databaseIsolation: DatabaseIsolation | null;
  projectKey: string;
  domain: string;
};

export type SetupDraft = {
  manifest: HarnessManifest;
  files: Record<string, string>;
  notes: string[];
  commands: InferredCommands;
  envCopyPaths: string[];
  stubFromExample: string[];
  missingEnvHints: string[];
  database: DetectedDatabase | null;
};

const isGitIgnored = (repoPath: string, relPath: string): boolean => (
  spawnSync('git', ['check-ignore', '-q', '--no-index', '--', relPath], { cwd: repoPath, stdio: 'ignore' }).status === 0
);

const isFile = (absPath: string): boolean => {
  try {
    return statSync(absPath).isFile();
  } catch {
    return false;
  }
};

const findStubbableExamples = (repoPath: string, projectRoot: string): string[] => listDirSafe(repoPath).filter((entry) => {
  if (!entry.endsWith(ENV_EXAMPLE_SUFFIX) || entry === ENV_EXAMPLE_SUFFIX) return false;
  if (!isFile(path.join(repoPath, entry))) return false;
  const target = entry.slice(0, -ENV_EXAMPLE_SUFFIX.length);
  return !existsSync(path.join(projectRoot, target)) && isGitIgnored(repoPath, target);
});

const envFilesFor = (envCopyPaths: string[], appDir: string): string[] => envCopyPaths.filter((file) => {
  const dir = path.posix.dirname(file);
  return dir === '.' || dir === appDir;
});

const containerDatabaseNote = (db: DetectedDatabase, service: string, isolation: DatabaseIsolation, hasCompose: boolean): string => {
  if (!hasCompose) return `Detected ${db.kind} but no preview service, so no compose was drafted for the "${service}" service.`;
  if (isolation === 'project') {
    return `Detected ${db.kind}; shared "${service}" service drafted in ${SHARED_COMPOSE_RELPATH} (network harness-<projectKey>-net). Per-project databases share schema across branches, so conflicting migrations can collide.`;
  }
  return `Detected ${db.kind}; per-task "${service}" service added to ${DEFAULT_PREVIEW_COMPOSE_RELPATH} and the app's connection URL points at it.`;
};

const databaseNotes = (db: DetectedDatabase, isolation: DatabaseIsolation, hasCompose: boolean): string[] => {
  const notes = [...db.notes];
  if (isContainerDatabaseKind(db.kind) && db.service) notes.push(containerDatabaseNote(db, db.service, isolation, hasCompose));
  else if (db.dataPath) notes.push(`Detected ${db.kind}; state lives in ${db.dataPath} (per task: inside each worktree; per project: Harness bind-mounts a shared copy).`);
  else notes.push(`Detected ${db.kind}.`);
  if (db.migrate === null && db.kind !== 'redis' && db.kind !== 'firestore') {
    notes.push('No migrate command found; set database.migrate if the schema needs applying on first start.');
  }
  if (db.envHints.length > 0) notes.push(`Database-related env keys: ${db.envHints.join(', ')}.`);
  return notes;
};

const multiServiceNotes = (repoPath: string, inference: PreviewInference, target: PreviewTarget | null): string[] => {
  const notes: string[] = [];
  const existing = readExistingCompose(repoPath);
  const primary = target ? `${target.appDir} as "${DEFAULT_PREVIEW_SERVICE}"` : 'nothing';
  if (existing) {
    const names = Object.keys(existing.services);
    notes.push(`Existing ${existing.file} defines services: ${names.length > 0 ? names.join(', ') : '(unparsed)'}. The draft only runs ${primary}; reuse/adapt those services in ${DEFAULT_PREVIEW_COMPOSE_RELPATH} (bind-mount .:/workspace, deps on named volumes installed in-container, no host ports:, bind 0.0.0.0, replace host.docker.internal/localhost dependencies with in-stack services).`);
  }
  if (inference.otherServices.length > 0) {
    const listed = inference.otherServices.slice(0, MAX_LISTED_SERVICES).map((service) => `${service.dir} (${service.framework})`);
    const more = inference.otherServices.length - listed.length;
    notes.push(`Multiple runnable services detected; also found ${listed.join(', ')}${more > 0 ? ` and ${more} more` : ''}. Add the ones the preview needs as compose services: browsers reach a service at ${kiriServiceUrl('<service>')}, services reach each other at http://<service>:<port> — e.g. point the web app's browser API URL at ${kiriServiceUrl('api')}.`);
  }
  return notes;
};

const serializeJson = (value: HarnessManifest | ReturnType<typeof draftProjectConfig>): string => `${JSON.stringify(value, null, SETUP_JSON_INDENT)}\n`;

export const draftSetup = (input: SetupDraftInput): SetupDraft => {
  const dirs = collectScanDirs(input.repoPath);
  const commands = inferCommands(dirs, detectNodePackageManager(dirs));
  const env = inspectEnvFiles(dirs, input.projectRoot, input.repoPath);
  const inference = inferPreview(input.repoPath, commands.install);
  const target = inference.target;
  const database = detectDatabase(input.repoPath);
  const isolation = input.databaseIsolation ?? 'task';
  const notes: string[] = [...(target?.notes ?? []), ...inference.notes];

  let composeFiles: Record<string, string> = {};
  if (target) {
    const appEnv = draftAppEnv(input.repoPath, target.appDir, DEFAULT_PREVIEW_SERVICE);
    notes.push(...appEnv.notes);
    const node = target.runtime === 'python' ? null : detectNodeMajor(input.repoPath, target.appDir);
    if (node) notes.push(node.source ? `Node ${node.major} from ${node.source}; the preview uses ${nodeRuntimeImage(node.major)}.` : `No Node version pinned in the repo; the preview uses ${nodeRuntimeImage(node.major)}.`);
    composeFiles = draftComposeFiles({
      target,
      service: DEFAULT_PREVIEW_SERVICE,
      healthPath: DEFAULT_PREVIEW_HEALTH_PATH,
      envFiles: envFilesFor(env.envCopyPaths, target.appDir),
      environment: appEnv.environment,
      database,
      isolation,
      nodeMajor: node?.major ?? DEFAULT_NODE_MAJOR,
    });
    if (target.framework === 'next') {
      notes.push('Next dev may reject cross-origin dev requests from the kiri host; add `allowedDevOrigins: ["*.kiri.local", "*.kiri.localhost"]` to next.config if HMR/assets fail.');
    }
  } else if (notes.length === 0) {
    notes.push('No web framework detected; preview disabled.');
  }
  notes.push(...multiServiceNotes(input.repoPath, inference, target));
  if (database) notes.push(...databaseNotes(database, isolation, target !== null));

  const stubFromExample = findStubbableExamples(input.repoPath, input.projectRoot);
  for (const example of stubFromExample) {
    notes.push(`${example} has no ${example.slice(0, -ENV_EXAMPLE_SUFFIX.length)} (gitignored); setupWorktree copies it as a stub — fill in real values if the app needs them.`);
  }

  const manifest = harnessManifestSchema.parse({
    version: HARNESS_MANIFEST_VERSION,
    preview: target ? { compose: DEFAULT_PREVIEW_COMPOSE_RELPATH, service: DEFAULT_PREVIEW_SERVICE, port: target.port, healthPath: DEFAULT_PREVIEW_HEALTH_PATH } : null,
    database: database ? { kind: database.kind, isolation, service: database.service, dataPath: database.dataPath, migrate: database.migrate } : null,
  });

  const existingText = readTextSafe(path.join(input.repoPath, PROJECT_CONFIG_RELPATH));
  const existing = existingText === null ? null : parseProjectConfig(existingText);
  if (existing?.error) notes.push(`${existing.error}; it was replaced by the drafted config.`);
  const projectConfig = mergeProjectConfig(draftProjectConfig({
    commands,
    envCopyPaths: env.envCopyPaths,
    stubFromExample,
  }), existing?.config ?? null);

  return {
    manifest,
    files: {
      [HARNESS_MANIFEST_RELPATH]: serializeJson(manifest),
      ...composeFiles,
      [PROJECT_CONFIG_RELPATH]: serializeJson(projectConfig),
    },
    notes,
    commands,
    envCopyPaths: env.envCopyPaths,
    stubFromExample,
    missingEnvHints: env.missingEnvHints,
    database,
  };
};
