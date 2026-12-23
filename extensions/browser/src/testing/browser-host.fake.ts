import { SUB_AGENTS } from '@sheavly/agents/agents/agents.utils';
import type { SubAgentShare } from '@sheavly/agents/agents/agents.types';
import type { ServiceConsumer, SettingValue } from '@sheavly/extension/extension/extension.types';
import { requireGrant } from '@sheavly/extension/extension/grants.utils';
import { ExtensionHost } from '@sheavly/extension/host/extension-host.service';
import { fakeExtension } from '@sheavly/extension/testing/extension.fake';
import { createHarness } from '@sheavly/host/host/host.helper';
import { runServices } from '@sheavly/host/run-services/run-services.helper';
import { noSubAgentRuns } from '@sheavly/host/testing/run-loop.fake';
import { routedProvider, say } from '@sheavly/testing/provider/routed-provider.fake';
import { createBrowserExtension } from '../browser/browser.helper.js';
import { FakeDriver } from './driver.fake.js';

/**
 * Activates the browser extension on host services built from a real harness, beside a stand-in
 * for `agents` whose write-only `sub-agents` service records the tool names shared with
 * sub-agents (the real one keeps them private).
 */
export async function activateBrowser(params: {
  settings?: Readonly<Record<string, SettingValue>>;
}) {
  const harness = createHarness({ provider: routedProvider({ go: [say('ok')] }), title: 'go' });
  const shared: string[] = [];
  const driver = new FakeDriver();
  const host = new ExtensionHost({
    extensions: [recordingAgents(shared), createBrowserExtension({ driver })],
    services: runServices({ harness, runSession: noSubAgentRuns }),
    ...(params.settings && { settings: params.settings }),
  });
  const { contributions, failed } = await host.activate({ signal: new AbortController().signal });

  return { contributions, failed, shared, host, driver };
}

/** An `agents` that checks the share grant like the real one and records what is shared. */
function recordingAgents(shared: string[]) {
  const grantedShare = (consumer: ServiceConsumer) => (share: SubAgentShare) => {
    const grants = consumer.manifest.grants ?? [];

    requireGrant({ extension: consumer.name, grants, grant: 'sub-agent:share' });

    for (const tool of share.tools ?? []) {
      shared.push(tool.name);
    }
  };

  return fakeExtension({
    name: 'agents',
    provides: [SUB_AGENTS.name],
    serviceGrants: { [SUB_AGENTS.name]: ['sub-agent:share'] },
    activate: ({ services }) => {
      const create = (consumer: ServiceConsumer) => ({ value: { share: grantedShare(consumer) } });

      services.provideFor({ key: SUB_AGENTS, create });

      return {};
    },
  });
}
