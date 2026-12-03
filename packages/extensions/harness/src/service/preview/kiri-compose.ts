import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';

import {
  KIRI_DOMAIN_PROBE_HOST,
  KIRI_DOMAIN_PROBE_TIMEOUT_MS,
  KIRI_DOMAINS,
  KIRI_KEY_LENGTH,
  KIRI_KEY_UNSAFE_CHARS,
  KIRI_PROJECT_PREFIX,
  KIRI_SHARED_NETWORK_ALIAS,
  KIRI_SHARED_NETWORK_SUFFIX,
  KIRI_SHARED_PROJECT_SUFFIX,
  PREVIEW_LOG_TAIL_LINES,
  PREVIEW_READY_FETCH_TIMEOUT_MS,
  PREVIEW_READY_MIN_ERROR_STATUS,
  PREVIEW_READY_POLL_MS,
} from './constants.ts';

export type KiriDomain = (typeof KIRI_DOMAINS)[number];

export type ComposeTarget = {
  projectName: string;
  composeFiles: string[];
  projectDirectory: string;
};

export const askKeyOf = (id: string): string => id.toLowerCase().replace(KIRI_KEY_UNSAFE_CHARS, '').slice(0, KIRI_KEY_LENGTH);

export const pathKeyOf = (absolutePath: string): string => askKeyOf(createHash('sha256').update(absolutePath).digest('hex'));

export const stackProjectName = (key: string): string => `${KIRI_PROJECT_PREFIX}${key}`;

export const sharedProjectName = (projectKey: string): string => `${KIRI_PROJECT_PREFIX}${projectKey}${KIRI_SHARED_PROJECT_SUFFIX}`;

export const sharedNetworkName = (projectKey: string): string => `${KIRI_PROJECT_PREFIX}${projectKey}${KIRI_SHARED_NETWORK_SUFFIX}`;

export const previewHostOf = (service: string, projectName: string, domain: KiriDomain): string => `${service}.${projectName}.${domain}`;

export const buildComposeArgs = (target: ComposeTarget, sub: string[]): string[] => [
  'compose',
  '-p', target.projectName,
  ...target.composeFiles.flatMap((file) => ['-f', file]),
  '--project-directory', target.projectDirectory,
  ...sub,
];

export const upArgs = (): string[] => ['up', '-d', '--wait'];

export const pullArgs = (): string[] => ['pull', '--quiet', '--ignore-buildable'];

export const downArgs = (removeVolumes: boolean): string[] => (
  removeVolumes ? ['down', '-v', '--remove-orphans'] : ['down', '--remove-orphans']
);

export const logsArgs = (service: string, tail = PREVIEW_LOG_TAIL_LINES): string[] => ['logs', '--no-color', '--tail', String(tail), service];

export const runningServicesArgs = (): string[] => ['ps', '--status', 'running', '--services'];

export const execShellArgs = (service: string, command: string): string[] => ['exec', '-T', service, 'sh', '-lc', command];

const yamlScalar = (value: string): string => JSON.stringify(value);

export const buildSharedDbOverride = (service: string, networkName: string): string => [
  'services:',
  `  ${yamlScalar(service)}:`,
  '    networks:',
  '      - default',
  `      - ${KIRI_SHARED_NETWORK_ALIAS}`,
  'networks:',
  `  ${KIRI_SHARED_NETWORK_ALIAS}:`,
  '    external: true',
  `    name: ${yamlScalar(networkName)}`,
  '',
].join('\n');

export const buildSharedFileDbOverride = (service: string, hostPath: string, containerPath: string): string => [
  'services:',
  `  ${yamlScalar(service)}:`,
  '    volumes:',
  '      - type: bind',
  `        source: ${yamlScalar(hostPath)}`,
  `        target: ${yamlScalar(containerPath)}`,
  '',
].join('\n');

export const formatPreviewError = (reason: string, logs: string): string => {
  const trimmed = logs.trim();
  return trimmed ? `${reason}\n\n${trimmed}` : reason;
};

export const execFailureText = (output: { stdout: string; stderr: string }): string => (
  (output.stderr.trim() || output.stdout.trim()).split('\n').slice(-PREVIEW_LOG_TAIL_LINES).join('\n')
);

export type HostResolves = (host: string) => Promise<boolean>;

const dnsResolves: HostResolves = (host) => lookup(host).then(() => true, () => false);

export const detectKiriDomain = async (
  resolves: HostResolves = dnsResolves,
  timeoutMs = KIRI_DOMAIN_PROBE_TIMEOUT_MS,
): Promise<KiriDomain> => {
  const [primary, fallback] = KIRI_DOMAINS;
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs);
    timer.unref();
  });
  const found = await Promise.race([resolves(`${KIRI_DOMAIN_PROBE_HOST}.${primary}`), timedOut]);
  clearTimeout(timer);
  return found ? primary : fallback;
};

export type Sleep = (ms: number) => Promise<void>;

export type ReadinessProbe = {
  url: string;
  timeoutMs: number;
  fetchFn: typeof fetch;
  sleep: Sleep;
  now?: () => number;
  pollMs?: number;
};

export const waitForPreviewReady = async (probe: ReadinessProbe): Promise<boolean> => {
  const now = probe.now ?? Date.now;
  const pollMs = probe.pollMs ?? PREVIEW_READY_POLL_MS;
  const deadline = now() + probe.timeoutMs;
  for (;;) {
    const response = await probe
      .fetchFn(probe.url, { redirect: 'manual', signal: AbortSignal.timeout(PREVIEW_READY_FETCH_TIMEOUT_MS) })
      .catch(() => null);
    if (response && response.status < PREVIEW_READY_MIN_ERROR_STATUS) return true;
    const remaining = deadline - now();
    if (remaining <= 0) return false;
    await probe.sleep(Math.min(pollMs, remaining));
  }
};
