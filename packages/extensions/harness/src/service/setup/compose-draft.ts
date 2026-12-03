import path from 'node:path';

import { stringify as stringifyYaml } from 'yaml';

import type { DatabaseIsolation } from '../../shared/manifest.ts';
import { DEFAULT_PREVIEW_COMPOSE_RELPATH } from '../../shared/manifest-constants.ts';
import {
  APP_HEALTHCHECK_TIMING,
  BUN_BOOTSTRAP_COMMAND,
  COMPOSE_GENERATED_HEADER,
  CONTAINER_DATABASE_SPECS,
  type ContainerDatabaseSpec,
  COREPACK_ENABLE_COMMAND,
  COREPACK_ENV,
  COREPACK_PACKAGE_MANAGERS,
  DB_HEALTHCHECK_TIMING,
  DB_VOLUME_NAME,
  GENERIC_DEV_SERVER_ENV,
  HARNESS_PREVIEW_HOST_VAR,
  isContainerDatabaseKind,
  NODE_MODULES_DIR,
  nodeRuntimeImage,
  PYTHON_INSTALL_BOOTSTRAP,
  PYTHON_RUNTIME_IMAGE,
  PYTHON_VENV_DIR,
  RUNTIME_HEALTH_INTERPRETERS,
  SHARED_COMPOSE_RELPATH,
  SHARED_NETWORK_NAME,
  VITE_ALLOWED_HOSTS_ENV,
  WORKSPACE_BIND_MOUNT,
  WORKSPACE_DIR,
} from './compose-constants.ts';
import type { DetectedDatabase } from './database-detect.ts';
import type { PreviewTarget } from './preview-inference.ts';

export type ComposeDraftInput = {
  target: PreviewTarget;
  service: string;
  healthPath: string;
  envFiles: string[];
  environment: Record<string, string>;
  database: DetectedDatabase | null;
  isolation: DatabaseIsolation;
  nodeMajor: number;
};

type Healthcheck = {
  test: string[];
  interval: string;
  timeout: string;
  retries: number;
  start_period?: string;
  start_interval?: string;
};

type ComposeService = {
  image: string;
  working_dir?: string;
  command?: string[];
  volumes: string[];
  env_file?: Array<{ path: string; required: boolean }>;
  environment?: Record<string, string>;
  expose?: string[];
  healthcheck: Healthcheck;
  depends_on?: Record<string, { condition: string }>;
};

type ComposeDocument = {
  services: Record<string, ComposeService>;
  volumes?: Record<string, Record<string, never>>;
  networks?: Record<string, { name: string }>;
};

const workspacePath = (relDir: string, sub?: string): string => {
  const base = relDir === '.' ? WORKSPACE_DIR : path.posix.join(WORKSPACE_DIR, relDir);
  return sub ? path.posix.join(base, sub) : base;
};

const volumeName = (prefix: string, relDir: string): string => {
  const bare = prefix.replace(/^\./, '');
  return relDir === '.' ? bare : `${bare}_${relDir.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
};

const escapeComposeDollars = (value: string): string => value.replace(/\$/g, '$$$$');

const usesCorepack = (target: PreviewTarget): boolean => (
  target.runtime === 'node' && target.packageManager !== null && COREPACK_PACKAGE_MANAGERS.includes(target.packageManager)
);

const depVolumes = (target: PreviewTarget): Array<{ name: string; mount: string }> => {
  if (target.runtime === 'python') {
    if (!target.installCommand?.startsWith('uv ')) return [];
    return [{ name: volumeName(PYTHON_VENV_DIR, target.installDir), mount: workspacePath(target.installDir, PYTHON_VENV_DIR) }];
  }
  return [...new Set([target.installDir, target.appDir])].map((dir) => ({
    name: volumeName(NODE_MODULES_DIR, dir),
    mount: workspacePath(dir, NODE_MODULES_DIR),
  }));
};

const startScript = (target: PreviewTarget): string => {
  const steps: string[] = [];
  if (usesCorepack(target)) steps.push(COREPACK_ENABLE_COMMAND);
  if (target.runtime === 'bun') steps.push(BUN_BOOTSTRAP_COMMAND);
  const bootstrap = PYTHON_INSTALL_BOOTSTRAP.find((entry) => target.installCommand?.startsWith(entry.installPrefix));
  if (target.runtime === 'python' && bootstrap) steps.push(bootstrap.bootstrap);
  if (target.installCommand) {
    steps.push(target.installDir === target.appDir
      ? target.installCommand
      : `(cd ${workspacePath(target.installDir)} && ${target.installCommand})`);
  }
  steps.push(target.devCommand);
  return escapeComposeDollars(steps.join(' && '));
};

const appEnvironment = (input: ComposeDraftInput) => {
  const { target, database } = input;
  const env: Record<string, string> = {};
  if (usesCorepack(target)) Object.assign(env, COREPACK_ENV);
  if (target.framework === 'node') Object.assign(env, GENERIC_DEV_SERVER_ENV, { PORT: String(target.port) });
  if (target.framework === 'vite') env[VITE_ALLOWED_HOSTS_ENV] = HARNESS_PREVIEW_HOST_VAR;
  Object.assign(env, input.environment);
  if (database?.service && isContainerDatabaseKind(database.kind)) {
    const spec = CONTAINER_DATABASE_SPECS[database.kind];
    env[spec.urlEnvVar] = spec.url(database.service);
  }
  return env;
};

const healthcheck = (input: ComposeDraftInput): Healthcheck => {
  const interpreter = RUNTIME_HEALTH_INTERPRETERS[input.target.runtime];
  const url = `http://127.0.0.1:${input.target.port}${input.healthPath}`;
  return { test: ['CMD', ...interpreter.argv, escapeComposeDollars(interpreter.probe(url))], ...APP_HEALTHCHECK_TIMING };
};

const appService = (input: ComposeDraftInput, withDbDependency: boolean): ComposeService => {
  const { target } = input;
  const service: ComposeService = {
    image: target.runtime === 'python' ? PYTHON_RUNTIME_IMAGE : nodeRuntimeImage(input.nodeMajor),
    working_dir: workspacePath(target.appDir),
    command: ['sh', '-lc', startScript(target)],
    volumes: [WORKSPACE_BIND_MOUNT, ...depVolumes(target).map((volume) => `${volume.name}:${volume.mount}`)],
    healthcheck: healthcheck(input),
  };
  if (input.envFiles.length > 0) service.env_file = input.envFiles.map((file) => ({ path: file, required: false }));
  const environment = appEnvironment(input);
  if (Object.keys(environment).length > 0) service.environment = environment;
  service.expose = [String(target.port)];
  if (withDbDependency && input.database?.service) {
    service.depends_on = { [input.database.service]: { condition: 'service_healthy' } };
  }
  return service;
};

const dbService = (database: DetectedDatabase): ComposeService | null => {
  if (!database.service || !isContainerDatabaseKind(database.kind)) return null;
  const spec: ContainerDatabaseSpec = CONTAINER_DATABASE_SPECS[database.kind];
  const service: ComposeService = {
    image: database.image ?? spec.image,
    volumes: [`${DB_VOLUME_NAME}:${spec.dataDir}`],
    healthcheck: { test: [...spec.healthcheck], ...DB_HEALTHCHECK_TIMING },
  };
  if (Object.keys(spec.environment).length > 0) service.environment = { ...spec.environment };
  return service;
};

const toYaml = (doc: ComposeDocument): string => COMPOSE_GENERATED_HEADER + stringifyYaml(doc, { indent: 2, lineWidth: 0 });

const emptyVolumes = (names: string[]): Record<string, Record<string, never>> => Object.fromEntries(names.map((name) => [name, {}]));

export const draftComposeFiles = (input: ComposeDraftInput) => {
  const db = input.database ? dbService(input.database) : null;
  const dbName = input.database?.service ?? null;
  const sharedDb = db !== null && input.isolation === 'project';
  const taskDb = db !== null && !sharedDb;

  const services: Record<string, ComposeService> = {};
  services[input.service] = appService(input, taskDb);
  const volumeNames = depVolumes(input.target).map((volume) => volume.name);
  if (taskDb && dbName) {
    services[dbName] = db;
    volumeNames.push(DB_VOLUME_NAME);
  }
  const preview: ComposeDocument = { services };
  if (volumeNames.length > 0) preview.volumes = emptyVolumes(volumeNames);
  const files: Record<string, string> = {};
  files[DEFAULT_PREVIEW_COMPOSE_RELPATH] = toYaml(preview);
  if (sharedDb && dbName) {
    const sharedServices: Record<string, ComposeService> = {};
    sharedServices[dbName] = db;
    files[SHARED_COMPOSE_RELPATH] = toYaml({
      services: sharedServices,
      volumes: emptyVolumes([DB_VOLUME_NAME]),
      networks: { default: { name: SHARED_NETWORK_NAME } },
    });
  }
  return files;
};
