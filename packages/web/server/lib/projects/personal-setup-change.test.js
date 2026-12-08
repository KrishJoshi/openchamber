import { afterEach, describe, expect, it } from 'vitest';
import os from 'os';
import path from 'path';
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { createProjectConfigRuntime } from './project-config.js';

const roots = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const createRuntime = async (initial) => {
  const projectsDirPath = await mkdtemp(path.join(os.tmpdir(), 'oc-personal-setup-change-'));
  roots.push(projectsDirPath);
  const runtime = createProjectConfigRuntime({ fsPromises: await import('fs/promises'), path, projectsDirPath });
  const file = runtime.resolveProjectConfigPath('project-1');
  if (initial) await writeFile(file, JSON.stringify(initial));
  return { runtime, read: async () => JSON.parse(await readFile(file, 'utf8')) };
};

const change = (add = {}, remove = {}) => ({
  add: { setupWorktree: [], teardownWorktree: [], projectActions: [], ...add },
  remove: { commands: [], actionIds: [], ...remove },
});

describe('changePersonalProjectSetup', () => {
  it('puts added entries first, dedupes, removes listed ones, and keeps unrelated keys', async () => {
    const { runtime, read } = await createRuntime({
      version: 1,
      scheduledTasks: [{ id: 'keep-me' }],
      draftStarters: [{ type: 'skill', name: 'review' }],
      'setup-worktree': ['bun install', 'old-harness setup', 'make db'],
      'setup-worktree-wait': true,
      teardownWorktree: ['old-harness down', 'docker compose down'],
      projectActions: [
        { id: 'mine', name: 'Mine', command: 'run mine', icon: null },
        { id: 'harness-preview', name: 'Old preview', command: 'old', icon: null },
        { id: 'harness-stale', name: 'Stale', command: 'stale', icon: null },
      ],
    });

    const setup = await runtime.changePersonalProjectSetup('project-1', change(
      {
        setupWorktree: ['harness setup', 'bun install'],
        teardownWorktree: ['harness down'],
        projectActions: [{ id: 'harness-preview', name: 'Preview', command: 'harness preview', autoOpenUrl: true }],
      },
      { commands: ['old-harness setup', 'old-harness down'], actionIds: ['harness-stale'] },
    ));

    const stored = await read();
    expect(stored.scheduledTasks).toEqual([{ id: 'keep-me' }]);
    expect(stored.draftStarters).toEqual([{ type: 'skill', name: 'review' }]);
    expect(stored['setup-worktree']).toEqual(['harness setup', 'bun install', 'make db']);
    expect(stored['setup-worktree-wait']).toBe(true);
    expect(stored.teardownWorktree).toEqual(['harness down', 'docker compose down']);
    expect(stored.projectActions.map((action) => [action.id, action.command])).toEqual([
      ['harness-preview', 'harness preview'],
      ['mine', 'run mine'],
    ]);
    expect(setup.personal.setupWorktree).toEqual(stored['setup-worktree']);
  });

  it('sets the wait flag only when the change names it, and writes into a missing file', async () => {
    const { runtime, read } = await createRuntime();
    await runtime.changePersonalProjectSetup('project-1', change({ setupWorktree: ['a'] }));
    expect(await read()).not.toHaveProperty('setup-worktree-wait');

    await runtime.changePersonalProjectSetup('project-1', change({ setupWorktreeWait: false }));
    const stored = await read();
    expect(stored['setup-worktree-wait']).toBe(false);
    expect(stored['setup-worktree']).toEqual(['a']);
  });
});
