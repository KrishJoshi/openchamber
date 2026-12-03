import { lookup } from 'node:dns/promises';

import { KIRI_DOMAIN_PROBE_HOST, KIRI_DOMAIN_PROBE_TIMEOUT_MS, KIRI_DOMAINS } from './constants.ts';

export const detectKiriDomain = async (): Promise<string> => {
  const [primary, fallback] = KIRI_DOMAINS;
  const probe = lookup(`${KIRI_DOMAIN_PROBE_HOST}.${primary}`).then(() => true, () => false);
  const timeout = new Promise<boolean>((resolve) => {
    setTimeout(() => resolve(false), KIRI_DOMAIN_PROBE_TIMEOUT_MS).unref();
  });
  return (await Promise.race([probe, timeout])) ? primary : fallback;
};
