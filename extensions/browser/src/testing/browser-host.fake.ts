import {
  createConsumerScope,
  createSubAgentScope,
  SUB_AGENTS,
} from '@sheavly/agents/agents/agents.utils';
import type { Extension, SettingValue } from '@sheavly/extension/extension/extension.types';
import { ExtensionHost } from '@sheavly/extension/host/extension-host.service';
import { fakeExtension } from '@sheavly/extension/testing/extension.fake';
import { createHarness } from '@sheavly/host/host/host.helper';
import { runServices } from '@sheavly/host/run-services/run-services.helper';
import { noSubAgentRuns } from '@sheavly/host/testing/run-loop.fake';
import { routedProvider, say } from '@sheavly/testing/provider/routed-provider.fake';
import { createBrowserExtension } from '../browser/browser.helper.js';
import { FakeDriver } from './driver.fake.js';

/** An `agents` whose `sub-agents` service is the real per-consumer scope over `raw`. */
function agentsOver(raw: Parameters<typeof createConsumerScope>[0]['raw']) {
  const grants: Record<string, string[]> = {};

  grants[SUB_AGENTS.name] = ['sub-agent:share'];

  return fakeExtension({
    name: 'agents',
    provides: [SUB_AGENTS.name],
    serviceGrants: grants,
    activate: ({ services }) => {
      const create = (consumer: Parameters<typeof createConsumerScope>[0]['consumer']) =>
        createConsumerScope({ raw, consumer });

      services.provideFor({ create, key: SUB_AGENTS });

      return {};
    },
  });
}

/**
 * Activates the browser extension on host services built from a real harness, beside an `agents`
 * stand-in that provides the real per-consumer share scope of `@sheavly/agents` (the grant is
 * checked, and what an extension shared is revoked when its scope is disarmed). `shared` holds
 * the lists a sub-agent starts with, live.
 */
export async function activateBrowser(
  params: {
    settings?: Readonly<Record<string, SettingValue>>;
    adjust?: (browser: Extension) => Extension;
  } = {},
) {
  const harness = createHarness({ provider: routedProvider({ go: [say('ok')] }), title: 'go' });
  const { scope: raw, shared } = createSubAgentScope();
  const driver = new FakeDriver();
  const agents = agentsOver(raw);
  const browser = (params.adjust ?? ((extension) => extension))(createBrowserExtension({ driver }));
  const host = new ExtensionHost({
    extensions: [agents, browser],
    services: runServices({ harness, runSession: noSubAgentRuns }),
    ...(params.settings && { settings: params.settings }),
  });
  const { contributions, failed } = await host.activate({ signal: new AbortController().signal });

  return { contributions, failed, shared, host, driver, harness };
}
