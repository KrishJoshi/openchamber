import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { z } from 'zod';

import { PREVIEW_STATUSES } from '../../shared/preview-protocol.ts';
import { PREVIEW_STATE_FILE_NAME } from './constants.ts';
import { describeError } from './errors.ts';

const storedPreviewSchema = z.object({
  key: z.string().min(1),
  worktree: z.string().min(1),
  projectRoot: z.string().min(1),
  status: z.enum(PREVIEW_STATUSES),
  lastActivityAt: z.number(),
});

const storedStateSchema = z.object({
  projects: z.array(z.string()).default([]),
  previews: z.array(storedPreviewSchema).default([]),
});

export type StoredPreview = z.infer<typeof storedPreviewSchema>;
export type StoredState = z.infer<typeof storedStateSchema>;

const EMPTY_STATE: StoredState = { projects: [], previews: [] };

const parseStoredState = (raw: string): StoredState => {
  try {
    const parsed = storedStateSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : EMPTY_STATE;
  } catch {
    return EMPTY_STATE;
  }
};

export class PreviewStore {
  private readonly file: string;
  private writing: Promise<void> = Promise.resolve();

  constructor(dataDir: string) {
    this.file = path.join(dataDir, PREVIEW_STATE_FILE_NAME);
  }

  async load(): Promise<StoredState> {
    const raw = await readFile(this.file, 'utf8').catch(() => null);
    return raw === null ? EMPTY_STATE : parseStoredState(raw);
  }

  save(state: StoredState): Promise<void> {
    this.writing = this.writing.then(() => this.write(state)).catch((cause: unknown) => {
      console.error(`[harness] could not save preview state: ${describeError(cause)}`);
    });
    return this.writing;
  }

  private async write(state: StoredState): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify(state, null, 2), 'utf8');
    await rename(temporary, this.file);
  }
}
