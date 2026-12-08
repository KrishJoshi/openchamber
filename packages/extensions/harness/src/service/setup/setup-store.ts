import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { z } from 'zod';

import { type SetupRecord, setupRecordSchema } from '../../shared/setup-protocol.ts';
import { SETUP_JSON_INDENT } from './constants.ts';
import { parseJsonSafe } from './repo-scanner.ts';

const storeSchema = z.object({ records: z.array(setupRecordSchema) });

const INTERRUPTED_DETAIL = 'Setup was interrupted because the Harness service restarted.';

export class SetupStore {
  private readonly records = new Map<string, SetupRecord>();
  private loaded = false;
  private writing: Promise<void> = Promise.resolve();

  constructor(private readonly filePath: string) {}

  async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    const raw = await readFile(this.filePath, 'utf8').catch(() => null);
    const parsed = raw === null ? null : storeSchema.safeParse(parseJsonSafe(raw));
    if (!parsed?.success) return;
    for (const record of parsed.data.records) {
      this.records.set(record.projectRoot, record.status === 'pending'
        ? { ...record, status: 'needs_attention', phase: null, detail: INTERRUPTED_DETAIL }
        : record);
    }
  }

  all(): SetupRecord[] {
    return [...this.records.values()];
  }

  get(projectRoot: string): SetupRecord | null {
    return this.records.get(projectRoot) ?? null;
  }

  async put(record: SetupRecord): Promise<void> {
    this.records.set(record.projectRoot, record);
    const snapshot = `${JSON.stringify({ records: [...this.records.values()] }, null, SETUP_JSON_INDENT)}\n`;
    this.writing = this.writing.then(() => this.write(snapshot), () => this.write(snapshot));
    await this.writing;
  }

  private async write(snapshot: string): Promise<void> {
    await mkdir(path.dirname(this.filePath), { recursive: true });
    const temp = `${this.filePath}.${process.pid}.tmp`;
    await writeFile(temp, snapshot, 'utf8');
    await rename(temp, this.filePath);
  }
}
