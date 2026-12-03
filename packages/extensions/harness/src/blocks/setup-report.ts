import type { HostClient } from '@openchamber/sdk';
import { mountButton, mountEmpty, mountList, mountText } from '@openchamber/sdk/ui';

import { z } from 'zod';

import type { Translate } from '../i18n/index.ts';
import { createSetupTranslator, type StepBadge } from '../shared/setup-messages.ts';

type ReportStep = { step: string; passed: boolean | null; summary: string };

const lineStep = (line: string): ReportStep => ({ step: line, passed: null, summary: '' });

const stepsSchema = z.array(z.union([
  z.object({ step: z.string(), passed: z.boolean(), summary: z.string().default('') }),
  z.string().transform(lineStep),
]));

const st = createSetupTranslator();

const splitLines = (text: string): ReportStep[] => text.split('\n').map((line) => line.trim()).filter(Boolean).map(lineStep);

const parseJson = (text: string) => {
  try {
    return z.json().parse(JSON.parse(text));
  } catch {
    return null;
  }
};

const parseSteps = (raw: string | undefined): ReportStep[] => {
  const text = raw?.trim();
  if (!text) return [];
  const parsed = stepsSchema.safeParse(parseJson(text));
  return parsed.success ? parsed.data : splitLines(text);
};

const badgeOf = (passed: boolean | null): StepBadge | undefined => {
  if (passed === null) return undefined;
  return passed ? { label: st('setup.step.passed'), tone: 'success' } : { label: st('setup.step.failed'), tone: 'error' };
};

const isHttpUrl = (value: string): boolean => z.url({ protocol: /^https?$/ }).safeParse(value).success;

export const renderSetupReport = (root: Element, args: Record<string, string>, host: HostClient, t: Translate): void => {
  mountText(root, { text: t('block.setup.title') });
  const steps = parseSteps(args.steps);
  if (steps.length === 0) mountEmpty(root, { title: t('block.setup.empty') });
  else {
    mountList(root, {
      items: steps.map((entry, index) => ({ id: String(index), title: entry.step, subtitle: entry.summary || undefined, badge: badgeOf(entry.passed) })),
      onSelect: () => undefined,
    });
  }
  const url = args.url?.trim();
  if (url && isHttpUrl(url)) {
    mountText(root, { text: `${t('block.setup.url')}: ${url}` });
    mountButton(root, { label: st('setup.report.open'), variant: 'outline', size: 'sm', onClick: () => { void host.openUrl(url); } });
  }
};
