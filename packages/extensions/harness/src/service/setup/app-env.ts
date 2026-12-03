import path from 'node:path';

import { kiriServiceUrl } from './compose-constants.ts';
import {
  API_URL_ENV_KEY_PATTERN,
  DEV_VARS_PREFIX,
  DOTENV_PREFIX,
  ENV_KEY_LINE_PATTERN,
  ENV_TEMPLATE_SUFFIXES,
  SELF_URL_ENV_KEY_PATTERN,
} from './draft-constants.ts';
import { listDirSafe, readTextSafe } from './repo-scanner.ts';

export type AppEnvDraft = { environment: Record<string, string>; notes: string[] };

type EnvTemplate = { keys: string[]; isDevVars: boolean };

const isEnvTemplate = (entry: string): boolean => (
  (entry.startsWith(DOTENV_PREFIX) || entry.startsWith(DEV_VARS_PREFIX)) && ENV_TEMPLATE_SUFFIXES.some((suffix) => entry.endsWith(suffix))
);

const listEnvTemplates = (repoPath: string, relDir: string): EnvTemplate[] => (
  listDirSafe(path.join(repoPath, relDir)).filter(isEnvTemplate).map((entry) => {
    const text = readTextSafe(path.join(repoPath, relDir, entry)) ?? '';
    return {
      keys: [...text.matchAll(ENV_KEY_LINE_PATTERN)].map((match) => match[1] ?? '').filter(Boolean),
      isDevVars: entry.startsWith(DEV_VARS_PREFIX),
    };
  })
);

export const draftAppEnv = (repoPath: string, appDir: string, service: string): AppEnvDraft => {
  const dirs = appDir === '.' ? ['.'] : ['.', appDir];
  const templates = dirs.flatMap((dir) => listEnvTemplates(repoPath, dir));
  const selfUrl = kiriServiceUrl(service);
  const environment: Record<string, string> = {};
  const notes: string[] = [];
  const devVarsKeys = new Set<string>();
  const apiKeys = new Set<string>();
  for (const template of templates) {
    for (const key of template.keys) {
      if (SELF_URL_ENV_KEY_PATTERN.test(key)) {
        if (template.isDevVars) devVarsKeys.add(key);
        else environment[key] = selfUrl;
      } else if (API_URL_ENV_KEY_PATTERN.test(key)) {
        apiKeys.add(key);
      }
    }
  }
  const mapped = Object.keys(environment);
  if (mapped.length > 0) notes.push(`Set ${mapped.join(', ')} to the preview URL (${selfUrl}).`);
  if (devVarsKeys.size > 0) {
    notes.push(`.dev.vars keys that look like the app's own URL (${[...devVarsKeys].join(', ')}): wrangler reads them from .dev.vars (not container env), so previews may need ${selfUrl} there or the app must derive its origin from the request.`);
  }
  if (apiKeys.size > 0) {
    notes.push(`Env keys that look like another service's URL: ${[...apiKeys].join(', ')}. If that service runs in this stack, point browser-facing values at ${kiriServiceUrl('<service>')} and server-side values at http://<service>:<port>.`);
  }
  return { environment, notes };
};
