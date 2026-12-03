import { afterEach, describe, expect, test } from 'bun:test';

import { detectNodeMajor, minimumNodeMajor } from './node-version.ts';
import { cleanupRepos, createRepo } from './setup.test-support.ts';

afterEach(cleanupRepos);

describe('minimumNodeMajor', () => {
  test.each([
    ['>=24', 24],
    ['^20.11', 20],
    ['24.x', 24],
    ['v24.1.0', 24],
    ['~18.17.0', 18],
    ['>=18 <23', 18],
    ['>= 20.9.0', 20],
    ['>20', 21],
    ['>20.5', 20],
    ['^18 || ^20 || >=22', 18],
    ['20 - 22', 20],
    ['lts/iron', 20],
    ['22', 22],
  ])('%s needs Node %d', (range, major) => {
    expect(minimumNodeMajor(range)).toBe(major);
  });

  test.each(['*', 'lts/*', 'node', '<20', 'latest', ''])('%s has no lower bound', (range) => {
    expect(minimumNodeMajor(range)).toBeNull();
  });
});

describe('detectNodeMajor', () => {
  test('defaults to 22 when nothing is pinned', () => {
    expect(detectNodeMajor(createRepo({ 'package.json': '{}' }), '.')).toEqual({ major: 22, source: null });
  });

  test('prefers .nvmrc over .node-version, .tool-versions and engines', () => {
    const repo = createRepo({
      '.nvmrc': 'v20.11.1\n',
      '.node-version': '18',
      '.tool-versions': 'nodejs 24.1.0\n',
      'package.json': JSON.stringify({ engines: { node: '>=26' } }),
    });
    expect(detectNodeMajor(repo, '.')).toEqual({ major: 20, source: '.nvmrc' });
  });

  test('reads .tool-versions nodejs entries and engines.node in order', () => {
    expect(detectNodeMajor(createRepo({ '.tool-versions': 'python 3.12.1\nnodejs 24.1.0\n' }), '.').major).toBe(24);
    expect(detectNodeMajor(createRepo({ 'package.json': JSON.stringify({ engines: { node: '^20.11' } }) }), '.')).toEqual({ major: 20, source: 'package.json' });
  });

  test('checks the app dir before the repo root and skips unparseable pins', () => {
    const repo = createRepo({
      '.nvmrc': '20',
      'apps/web/.nvmrc': 'lts/*',
      'apps/web/package.json': JSON.stringify({ engines: { node: '>=24.0.0' } }),
    });
    expect(detectNodeMajor(repo, 'apps/web')).toEqual({ major: 24, source: 'apps/web/package.json' });
    expect(detectNodeMajor(repo, '.')).toEqual({ major: 20, source: '.nvmrc' });
  });

  test('falls back to the node version a Dockerfile builds on', () => {
    const repo = createRepo({ 'src/web/package.json': '{}', 'src/web/Dockerfile': 'ARG NODE_VERSION=24.22.1-alpine3.24\nFROM --platform=linux/amd64 node:${NODE_VERSION} AS deps\n' });
    expect(detectNodeMajor(repo, 'src/web')).toEqual({ major: 24, source: 'src/web/Dockerfile' });
    expect(detectNodeMajor(createRepo({ Dockerfile: 'FROM docker.io/library/node:20-slim\n' }), '.').major).toBe(20);
  });

  test('clamps to the supported majors', () => {
    expect(detectNodeMajor(createRepo({ '.nvmrc': '14' }), '.').major).toBe(18);
    expect(detectNodeMajor(createRepo({ '.nvmrc': '40' }), '.').major).toBe(26);
  });
});
