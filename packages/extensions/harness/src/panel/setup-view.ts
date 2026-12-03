import type { HostClient } from '@openchamber/sdk';
import { mountBadge, mountBanner, mountButton, mountEmpty, mountList, mountSpinner, mountText } from '@openchamber/sdk/ui';

import type { DatabaseIsolation, DatabaseKind } from '../shared/manifest.ts';
import { continueSetup, fetchSetupStatus, startSetup } from '../shared/setup-client.ts';
import { createSetupTranslator, type StepBadge } from '../shared/setup-messages.ts';
import type { SetupRecord, SetupStartResponse, SetupStepResult } from '../shared/setup-protocol.ts';
import { STATUS_LABELS, STATUS_TONES } from './constants.ts';

type ViewState = {
  directory: string | null;
  record: SetupRecord | null;
  choice: DatabaseKind | null;
  error: string | null;
  starting: boolean;
};

const t = createSetupTranslator();

const stepBadge = (step: SetupStepResult): StepBadge => {
  if (step.skipped) return { label: t('setup.step.skipped'), tone: 'neutral' };
  return step.passed ? { label: t('setup.step.passed'), tone: 'success' } : { label: t('setup.step.failed'), tone: 'error' };
};

export const mountSetupView = (parent: Element, host: HostClient) => {
  const root = document.createElement('div');
  parent.append(root);
  const state: ViewState = { directory: null, record: null, choice: null, error: null, starting: false };

  const request = async (send: (directory: string) => Promise<SetupStartResponse>): Promise<void> => {
    if (!state.directory) return;
    state.starting = true;
    state.error = null;
    render();
    try {
      const response = await send(state.directory);
      state.choice = response.state === 'needs_isolation' ? response.databaseKind : null;
      if (response.state === 'started' || response.state === 'busy') state.record = response.record;
      if (response.state === 'error') state.error = response.error;
    } catch (error) {
      state.error = error instanceof Error ? error.message : String(error);
    }
    state.starting = false;
    render();
  };

  const start = (isolation?: DatabaseIsolation): Promise<void> => request((directory) => startSetup(host, directory, isolation));
  const resume = (): Promise<void> => request((directory) => continueSetup(host, directory));

  const renderRecord = (record: SetupRecord | null): void => {
    const status = record?.status ?? 'none';
    mountBadge(root, { label: t(STATUS_LABELS[status]), tone: STATUS_TONES[status] });
    if (record?.phase && status === 'pending') mountSpinner(root, { size: 'sm', label: record.phase });
    if (record?.branch) mountText(root, { text: t('setup.branch', { branch: record.branch }) });
    if (record && record.repairAttempts > 0) mountText(root, { text: t('setup.repairs', { count: String(record.repairAttempts) }) });
    if (record?.detail) mountBanner(root, { tone: status === 'needs_attention' ? 'warning' : 'info', title: record.detail });
    if (record && record.steps.length > 0) {
      mountList(root, {
        items: record.steps.map((step, index) => ({ id: `${index}`, title: step.step, subtitle: step.summary, badge: stepBadge(step) })),
        onSelect: () => undefined,
      });
    }
    const previewUrl = record?.previewUrl;
    if (previewUrl) mountText(root, { text: t('setup.preview', { url: previewUrl }), onOpenUrl: (url) => { void host.openUrl(url); } });
    if (status === 'ready' && record?.branch) mountBanner(root, { tone: 'success', title: t('setup.pr', { branch: record.branch }) });
  };

  const renderActions = (record: SetupRecord | null): void => {
    const pending = record?.status === 'pending';
    const label = record ? t('setup.rerun') : t('setup.start');
    const continuable = record?.status === 'needs_attention' && record.continuation !== null;
    if (continuable) mountButton(root, { label: t('setup.continue'), disabled: state.starting, loading: state.starting, onClick: () => { void resume(); } });
    mountButton(root, {
      label,
      variant: continuable ? 'outline' : 'default',
      disabled: pending || state.starting,
      loading: state.starting && !continuable,
      onClick: () => { void start(record?.databaseIsolation ?? undefined); },
    });
    const sessionId = record?.sessionId;
    if (sessionId) mountButton(root, { label: t('setup.openSession'), variant: 'outline', onClick: () => { void host.openSession(sessionId); } });
  };

  const renderChoice = (kind: DatabaseKind): void => {
    mountText(root, { text: t('setup.db.question', { kind }) });
    mountButton(root, { label: t('setup.db.task'), onClick: () => { void start('task'); } });
    mountButton(root, { label: t('setup.db.project'), variant: 'outline', onClick: () => { void start('project'); } });
  };

  const render = (): void => {
    root.replaceChildren();
    mountText(root, { text: t('setup.heading') });
    if (!state.directory) {
      mountEmpty(root, { title: t('setup.noProject') });
      return;
    }
    renderRecord(state.record);
    if (state.error) mountBanner(root, { tone: 'error', title: t('setup.failed'), body: state.error });
    if (state.choice) renderChoice(state.choice);
    else renderActions(state.record);
  };

  const refresh = async (): Promise<void> => {
    const directory = state.directory;
    if (!directory) {
      render();
      return;
    }
    try {
      const record = await fetchSetupStatus(host, directory);
      if (state.directory === directory) state.record = record;
    } catch (error) {
      state.error = error instanceof Error ? error.message : String(error);
    }
    render();
  };

  return {
    setDirectory: (directory: string | null): void => {
      if (directory === state.directory) return;
      Object.assign(state, { directory, record: null, choice: null, error: null });
      void refresh();
    },
    applyRecord: (record: SetupRecord): void => {
      if (!state.record || record.projectRoot !== state.record.projectRoot) {
        void refresh();
        return;
      }
      state.record = record;
      render();
    },
  };
};
