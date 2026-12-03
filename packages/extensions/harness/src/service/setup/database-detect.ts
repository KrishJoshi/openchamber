import { existsSync } from 'node:fs';
import path from 'node:path';

import type { DatabaseKind } from '../../shared/manifest.ts';
import { detectNodePackageManager, execPrefixFor, formatNodeScript } from './command-inferrer.ts';
import { CONTAINER_DATABASE_SPECS, DB_SERVICE_NAME, isContainerDatabaseKind, WORKSPACE_DIR } from './compose-constants.ts';
import {
  COMPOSE_IMAGE_KINDS,
  D1_DATABASE_NAME_PATTERN,
  D1_MARKER,
  D1_MIGRATE_SCRIPTS,
  D1_STATE_DIR,
  DATABASE_URL_ENV_PATTERN,
  DEPENDENCY_KINDS,
  DIALECT_KINDS,
  DRIZZLE_CONFIG_FILES,
  DRIZZLE_DIALECT_PATTERN,
  DRIZZLE_MIGRATE_COMMAND,
  ENV_TEMPLATE_FILES,
  FIREBASE_IMPORT_FLAG_PATTERN,
  FIRESTORE_EMULATOR_HOST_ENV,
  MIGRATE_SCRIPTS,
  PRISMA_DATASOURCE_PATTERN,
  PRISMA_FILE_URL_PATTERN,
  PRISMA_MIGRATE_COMMAND,
  PRISMA_PROVIDER_PATTERN,
  PRISMA_SCHEMA_RELPATH,
  SQLITE_FILE_EXTENSIONS,
  SUPABASE_ENV_KEY_PATTERN,
  SUPABASE_MARKERS,
} from './database-constants.ts';
import { WRANGLER_CONFIG_FILES } from './draft-constants.ts';
import { readExistingCompose, readFirebaseConfig } from './repo-probes.ts';
import { collectScanDirs, listDirSafe, readTextSafe, type ScanDir } from './repo-scanner.ts';

export type DetectedDatabase = {
  kind: DatabaseKind;
  service: string | null;
  dataPath: string | null;
  migrate: string | null;
  image: string | null;
  envHints: string[];
  notes: string[];
};

type Finding = {
  kind: DatabaseKind;
  dataPath?: string | null;
  image?: string | null;
  envHints?: string[];
  notes?: string[];
};

type DetectContext = { repoPath: string; dirs: ScanDir[] };

const relJoin = (relDir: string, rel: string): string => (relDir === '.' ? rel : path.posix.join(relDir, rel));

const kindFromDialect = (dialect: string): DatabaseKind | null => {
  const value = dialect.toLowerCase();
  return DIALECT_KINDS.find((entry) => entry.pattern.test(value))?.kind ?? null;
};

const findWranglerD1 = (ctx: DetectContext): { dir: ScanDir; databaseName: string | null } | null => {
  for (const dir of ctx.dirs) {
    for (const file of WRANGLER_CONFIG_FILES) {
      const text = readTextSafe(path.join(dir.absDir, file));
      if (text?.includes(D1_MARKER)) return { dir, databaseName: D1_DATABASE_NAME_PATTERN.exec(text)?.[1] ?? null };
    }
  }
  return null;
};

const detectD1 = (ctx: DetectContext): Finding | null => {
  const found = findWranglerD1(ctx);
  return found ? { kind: 'd1', dataPath: relJoin(found.dir.relDir, D1_STATE_DIR) } : null;
};

const detectFirestore = (ctx: DetectContext): Finding | null => {
  const config = readFirebaseConfig(ctx.repoPath);
  const firestore = config?.emulators?.firestore;
  if (!firestore) return null;
  const scripts = Object.values(ctx.dirs[0]?.packageJson?.scripts ?? {});
  const importDir = scripts.map((script) => FIREBASE_IMPORT_FLAG_PATTERN.exec(script)?.[1] ?? null).find((dir) => dir !== null);
  const notes = [
    `Firestore emulator configured in firebase.json (port ${firestore.port ?? 'default'}). Run it as a compose service (an image with firebase-tools + a JRE, \`firebase emulators:start --only firestore\` bound to 0.0.0.0) and set ${FIRESTORE_EMULATOR_HOST_ENV}=<service>:<port> on every service that talks to Firestore.`,
  ];
  const pubsub = config.emulators?.pubsub;
  if (pubsub) {
    notes.push(`Pub/Sub emulator also configured (port ${pubsub.port ?? 'default'}); it can share the emulator service — set PUBSUB_EMULATOR_HOST to that service and create topics/subscriptions in a one-shot init service.`);
  }
  return { kind: 'firestore', dataPath: importDir ?? null, envHints: [FIRESTORE_EMULATOR_HOST_ENV], notes };
};

const detectFromCompose = (ctx: DetectContext): Finding | null => {
  const compose = readExistingCompose(ctx.repoPath);
  for (const [name, service] of Object.entries(compose?.services ?? {})) {
    const image = service.image;
    if (!image) continue;
    const match = COMPOSE_IMAGE_KINDS.find((entry) => entry.pattern.test(image));
    if (match) return { kind: match.kind, image, notes: [`Database image taken from service "${name}" in ${compose?.file}.`] };
  }
  return null;
};

const detectPrisma = (ctx: DetectContext): Finding | null => {
  for (const dir of ctx.dirs) {
    const schema = readTextSafe(path.join(dir.absDir, PRISMA_SCHEMA_RELPATH));
    const datasource = schema ? PRISMA_DATASOURCE_PATTERN.exec(schema)?.[1] : undefined;
    const provider = datasource ? PRISMA_PROVIDER_PATTERN.exec(datasource)?.[1] : undefined;
    const kind = provider ? kindFromDialect(provider) : null;
    if (!kind || !datasource) continue;
    const fileUrl = PRISMA_FILE_URL_PATTERN.exec(datasource)?.[1];
    const prismaDir = path.posix.dirname(relJoin(dir.relDir, PRISMA_SCHEMA_RELPATH));
    const dataPath = kind === 'sqlite' && fileUrl ? path.posix.normalize(path.posix.join(prismaDir, fileUrl)) : null;
    return { kind, dataPath };
  }
  return null;
};

const detectDrizzle = (ctx: DetectContext): Finding | null => {
  for (const dir of ctx.dirs) {
    for (const file of DRIZZLE_CONFIG_FILES) {
      const dialect = DRIZZLE_DIALECT_PATTERN.exec(readTextSafe(path.join(dir.absDir, file)) ?? '')?.[1];
      const kind = dialect ? kindFromDialect(dialect) : null;
      if (kind) return { kind };
    }
  }
  return null;
};

const envTemplateTexts = (ctx: DetectContext): string[] => ctx.dirs.flatMap((dir) => (
  ENV_TEMPLATE_FILES.map((file) => readTextSafe(path.join(dir.absDir, file))).filter((text): text is string => text !== null)
));

const detectSupabase = (ctx: DetectContext): Finding | null => {
  if (!SUPABASE_MARKERS.some((marker) => existsSync(path.join(ctx.repoPath, marker)))) return null;
  const keys = envTemplateTexts(ctx)
    .flatMap((text) => text.split(/\r?\n/))
    .map((line) => line.split('=')[0]?.trim() ?? '')
    .filter((key) => SUPABASE_ENV_KEY_PATTERN.test(key));
  return {
    kind: 'postgres',
    envHints: [...new Set(keys)],
    notes: [
      'Supabase project detected (supabase/). The draft adds a plain postgres `db` for DATABASE_URL, but the app\'s Supabase client (SUPABASE_URL/keys) needs the Supabase API, not raw postgres: either keep pointing it at a hosted Supabase project via the copied env files, or add the Supabase services (auth/rest/kong) to the stack. Migrations live in supabase/migrations and have no package script — set database.migrate to apply them (e.g. `supabase db push --db-url "$DATABASE_URL"`).',
    ],
  };
};

const detectFromEnvTemplates = (ctx: DetectContext): Finding | null => {
  for (const text of envTemplateTexts(ctx)) {
    for (const match of text.matchAll(DATABASE_URL_ENV_PATTERN)) {
      const kind = match[2] ? kindFromDialect(match[2]) : null;
      if (kind && match[1]) return { kind, envHints: [match[1]] };
    }
  }
  return null;
};

const detectFromDependencies = (ctx: DetectContext): Finding | null => {
  const deps = new Set(ctx.dirs.flatMap((dir) => [
    ...Object.keys(dir.packageJson?.dependencies ?? {}),
    ...Object.keys(dir.packageJson?.devDependencies ?? {}),
  ]));
  const match = DEPENDENCY_KINDS.find((entry) => entry.deps.some((dep) => deps.has(dep)));
  return match ? { kind: match.kind } : null;
};

const detectSqliteFiles = (ctx: DetectContext): Finding | null => {
  const file = listDirSafe(ctx.repoPath).find((entry) => SQLITE_FILE_EXTENSIONS.some((ext) => entry.endsWith(ext)));
  return file ? { kind: 'sqlite', dataPath: file } : null;
};

const PROBES: ReadonlyArray<(ctx: DetectContext) => Finding | null> = [
  detectD1,
  detectFirestore,
  detectFromCompose,
  detectPrisma,
  detectDrizzle,
  detectSupabase,
  detectFromEnvTemplates,
  detectFromDependencies,
  detectSqliteFiles,
];

const withDirPrefix = (dir: ScanDir, command: string): string => (
  dir.relDir === '.' ? command : `cd ${WORKSPACE_DIR}/${dir.relDir} && ${command}`
);

const packageManagerFor = (ctx: DetectContext, dir: ScanDir) => {
  const root = ctx.dirs[0];
  return detectNodePackageManager(root && root !== dir ? [dir, root] : [dir]) ?? 'npm';
};

const scriptMigrate = (ctx: DetectContext, scriptNames: readonly string[]): string | null => {
  for (const dir of ctx.dirs) {
    const scripts = dir.packageJson?.scripts ?? {};
    const name = scriptNames.find((candidate) => Boolean(scripts[candidate]));
    if (name) return withDirPrefix(dir, formatNodeScript(packageManagerFor(ctx, dir), name, scripts[name] ?? ''));
  }
  return null;
};

const toolMigrate = (ctx: DetectContext, dir: ScanDir | undefined, tool: string): string | null => (
  dir ? withDirPrefix(dir, `${execPrefixFor(packageManagerFor(ctx, dir))} ${tool}`) : null
);

const inferMigrate = (ctx: DetectContext, kind: DatabaseKind): string | null => {
  if (kind === 'd1') {
    const fromScript = scriptMigrate(ctx, D1_MIGRATE_SCRIPTS);
    const d1 = findWranglerD1(ctx);
    if (fromScript || !d1?.databaseName) return fromScript;
    return toolMigrate(ctx, d1.dir, `wrangler d1 migrations apply ${d1.databaseName} --local`);
  }
  if (kind === 'firestore' || kind === 'redis') return null;
  const fromScript = scriptMigrate(ctx, MIGRATE_SCRIPTS);
  if (fromScript) return fromScript;
  const prismaDir = ctx.dirs.find((dir) => existsSync(path.join(dir.absDir, PRISMA_SCHEMA_RELPATH)));
  if (prismaDir) return toolMigrate(ctx, prismaDir, PRISMA_MIGRATE_COMMAND);
  const drizzleDir = ctx.dirs.find((dir) => DRIZZLE_CONFIG_FILES.some((file) => existsSync(path.join(dir.absDir, file))));
  return toolMigrate(ctx, drizzleDir, DRIZZLE_MIGRATE_COMMAND);
};

export const detectDatabase = (repoPath: string): DetectedDatabase | null => {
  const ctx: DetectContext = { repoPath, dirs: collectScanDirs(repoPath) };
  for (const probe of PROBES) {
    const finding = probe(ctx);
    if (!finding) continue;
    const container = isContainerDatabaseKind(finding.kind);
    return {
      kind: finding.kind,
      service: container ? DB_SERVICE_NAME : null,
      dataPath: container ? null : (finding.dataPath ?? null),
      migrate: inferMigrate(ctx, finding.kind),
      image: isContainerDatabaseKind(finding.kind) ? (finding.image ?? CONTAINER_DATABASE_SPECS[finding.kind].image) : null,
      envHints: finding.envHints ?? [],
      notes: finding.notes ?? [],
    };
  }
  return null;
};
