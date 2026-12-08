import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { PROJECTS_DIR_NAME } from '../preview/constants.ts';
import { pathKeyOf } from '../preview/kiri-compose.ts';
import { canonicalPath } from '../preview/worktrees.ts';
import { parseJsonSafe } from '../setup/repo-scanner.ts';
import { insideRoot } from '../setup/setup-workspace.ts';
import {
  STORED_SETUP_DIR_NAME,
  STORED_SETUP_FILES_DIR,
  STORED_SETUP_INDEX_FILE,
  STORED_SETUP_JSON_INDENT,
  STORED_SETUP_VERSION,
} from './constants.ts';
import { type StoredSetup, storedSetupSchema } from './schema.ts';

export type StoredSetupInput = Omit<StoredSetup, 'version' | 'projectRoot' | 'files'> & {
  projectRoot: string;
  files: Record<string, string>;
};

const parseStored = (raw: string | null): StoredSetup | null => {
  if (raw === null) return null;
  const parsed = storedSetupSchema.safeParse(parseJsonSafe(raw));
  return parsed.success ? parsed.data : null;
};

export class StoredSetups {
  private writing: Promise<unknown> = Promise.resolve();

  constructor(private readonly dataDir: string) {}

  dirOf(projectRoot: string): string {
    return path.join(this.dataDir, PROJECTS_DIR_NAME, pathKeyOf(canonicalPath(projectRoot)), STORED_SETUP_DIR_NAME);
  }

  filesRootOf(projectRoot: string): string {
    return path.join(this.dirOf(projectRoot), STORED_SETUP_FILES_DIR);
  }

  async read(projectRoot: string): Promise<StoredSetup | null> {
    await this.writing.catch(() => undefined);
    const raw = await readFile(path.join(this.dirOf(projectRoot), STORED_SETUP_INDEX_FILE), 'utf8').catch(() => null);
    const stored = parseStored(raw);
    return stored && existsSync(this.filesRootOf(projectRoot)) ? stored : null;
  }

  async list(): Promise<StoredSetup[]> {
    const projectsDir = path.join(this.dataDir, PROJECTS_DIR_NAME);
    const keys = await readdir(projectsDir).catch(() => []);
    const found: StoredSetup[] = [];
    for (const key of keys) {
      const raw = await readFile(path.join(projectsDir, key, STORED_SETUP_DIR_NAME, STORED_SETUP_INDEX_FILE), 'utf8').catch(() => null);
      const stored = parseStored(raw);
      if (stored) found.push(stored);
    }
    return found;
  }

  save(input: StoredSetupInput): Promise<StoredSetup> {
    return this.serialize(() => this.write(input));
  }

  update(projectRoot: string, patch: Partial<Pick<StoredSetup, 'savedToRepo' | 'personal'>>): Promise<StoredSetup | null> {
    return this.serialize(async () => {
      const dir = this.dirOf(projectRoot);
      const current = parseStored(await readFile(path.join(dir, STORED_SETUP_INDEX_FILE), 'utf8').catch(() => null));
      if (!current) return null;
      const next = { ...current, ...patch };
      await this.writeIndex(dir, next);
      return next;
    });
  }

  forget(projectRoot: string): Promise<void> {
    return this.serialize(() => rm(this.dirOf(projectRoot), { recursive: true, force: true }));
  }

  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const next = this.writing.catch(() => undefined).then(work);
    this.writing = next;
    return next;
  }

  private async write(input: StoredSetupInput): Promise<StoredSetup> {
    const projectRoot = canonicalPath(input.projectRoot);
    const dir = this.dirOf(projectRoot);
    const staging = `${dir}.${process.pid}.tmp`;
    await rm(staging, { recursive: true, force: true });
    const filesRoot = path.join(staging, STORED_SETUP_FILES_DIR);
    await mkdir(filesRoot, { recursive: true });
    for (const [relPath, content] of Object.entries(input.files)) {
      const absolute = insideRoot(filesRoot, relPath);
      await mkdir(path.dirname(absolute), { recursive: true });
      await writeFile(absolute, content, 'utf8');
    }
    const stored: StoredSetup = { ...input, version: STORED_SETUP_VERSION, projectRoot, files: Object.keys(input.files).sort() };
    await this.writeIndex(staging, stored);
    await rm(dir, { recursive: true, force: true });
    await rename(staging, dir);
    return stored;
  }

  private async writeIndex(dir: string, stored: StoredSetup): Promise<void> {
    const file = path.join(dir, STORED_SETUP_INDEX_FILE);
    const temporary = `${file}.${process.pid}.tmp`;
    await writeFile(temporary, `${JSON.stringify(stored, null, STORED_SETUP_JSON_INDENT)}\n`, 'utf8');
    await rename(temporary, file);
  }
}
