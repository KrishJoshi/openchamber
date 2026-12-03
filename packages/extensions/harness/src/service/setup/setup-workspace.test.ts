import { afterEach, describe, expect, test } from 'bun:test';

import { SETUP_MULTI_SERVICE_TIMEOUT_MS, SETUP_TOTAL_TIMEOUT_MS } from './constants.ts';
import { setupWallTimeMs } from './setup-workspace.ts';
import { cleanupRepos, createRepo } from './setup.test-support.ts';

afterEach(cleanupRepos);

const compose = (...services: string[]): string => `services:\n${services.map((name) => `  ${name}:\n    image: busybox\n`).join('')}`;

describe('setupWallTimeMs', () => {
  test('uses the standard cap for up to two services', () => {
    expect(setupWallTimeMs(createRepo({ '.harness/compose.yaml': compose('app', 'db') }))).toBe(SETUP_TOTAL_TIMEOUT_MS);
    expect(setupWallTimeMs(createRepo({}))).toBe(SETUP_TOTAL_TIMEOUT_MS);
  });

  test('uses the longer cap when the drafted compose has more than two services', () => {
    expect(setupWallTimeMs(createRepo({ '.harness/compose.yaml': compose('app', 'api', 'db') }))).toBe(SETUP_MULTI_SERVICE_TIMEOUT_MS);
  });

  test('uses the longer cap when the repo\'s own compose has more than two services', () => {
    expect(setupWallTimeMs(createRepo({ '.harness/compose.yaml': compose('app'), 'docker-compose.yml': compose('web', 'api', 'worker') }))).toBe(SETUP_MULTI_SERVICE_TIMEOUT_MS);
  });
});
