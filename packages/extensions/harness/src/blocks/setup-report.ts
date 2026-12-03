import type { HostClient } from '@openchamber/sdk';
import { mountEmpty, mountList, mountText } from '@openchamber/sdk/ui';

import { z } from 'zod';

import type { Translate } from '../i18n/index.ts';

const splitLines = (raw: string): string[] => raw.split('\n').map((line) => line.trim()).filter(Boolean);

const stepsSchema = z.array(z.string());

const parseSteps = (raw: string | undefined): string[] => {
  if (!raw?.trim()) return [];
  try {
    const parsed = stepsSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : splitLines(raw);
  } catch {
    return splitLines(raw);
  }
};

export const renderSetupReport = (root: Element, args: Record<string, string>, host: HostClient, t: Translate): void => {
  mountText(root, { text: t('block.setup.title') });
  const steps = parseSteps(args.steps);
  if (steps.length === 0) mountEmpty(root, { title: t('block.setup.empty') });
  else mountList(root, { items: steps.map((title, index) => ({ id: String(index), title })), onSelect: () => undefined });
  const url = args.url;
  if (url) mountText(root, { text: `${t('block.setup.url')}: [${url}](${url})`, onOpenUrl: (target) => { void host.openUrl(target); } });
};
