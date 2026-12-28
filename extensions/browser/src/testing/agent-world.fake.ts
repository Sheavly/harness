import { runTool } from '@sheavly/core/tool/tool.helper';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { SessionRef } from '@sheavly/protocol/session/session.types';
import { MAX_BROWSERS } from '../session/browser-sessions.constants.js';
import { activateBrowser } from './browser-host.fake.js';

/** The address of a page of the site `name`. */
export const siteOf = (name: string) => `https://${name}.example.com/start`;

/**
 * The browser extension activated in a real host with a fake driver, and agents to call its tools
 * as: the main session and sub-agents started under it. `call` runs a tool as the loop does, for
 * the session given, and returns the message the model reads.
 */
export async function agentWorld(params: Parameters<typeof activateBrowser>[0] = {}) {
  const world = await activateBrowser(params);
  const { harness, contributions } = world;
  let calls = 0;
  const next = (label: string) => callIdSchema.parse(`${label}-${(calls += 1)}`);
  const agent = (): SessionRef =>
    harness.sessions.startChild({
      parentId: harness.mainSession.id,
      startedByCall: next('start'),
      title: 'tester',
    });
  const call = (
    session: SessionRef,
    name: string,
    input: Record<string, unknown> = {},
    signal = new AbortController().signal,
  ) =>
    runTool({
      tools: [...contributions.tools],
      signal,
      session,
      call: { id: next('call'), name, input: { description: 'a test call', ...input } },
    });
  const alive = () => world.driver.browsers.filter((browser) => browser.closeCalls.length === 0);
  const open = (agent: SessionRef, name: string) =>
    call(agent, 'browser_open', { url: siteOf(name) });
  /** The main agent and a sub-agent, each with a browser open on a page of its own. */
  const pair = async () => {
    const tester = agent();

    await open(harness.mainSession, 'main');
    await open(tester, 'tester');

    const [mainBrowser, testerBrowser] = world.driver.browsers;

    return { tester, mainBrowser: mainBrowser!, testerBrowser: testerBrowser! };
  };
  /** `count` sub-agents, each with a browser open. */
  const fill = async (count: number) => {
    const agents = Array.from({ length: count }, () => agent());

    for (const [index, one] of agents.entries()) {
      await open(one, `a${index}`);
    }

    return agents;
  };

  /** Every place taken: the main agent and sub-agents up to the limit, each with a browser open. */
  const full = async () => {
    const subAgents = await fill(MAX_BROWSERS - 1);

    await open(harness.mainSession, 'main');

    return subAgents;
  };

  return { ...world, main: harness.mainSession, agent, call, alive, open, pair, fill, full };
}
