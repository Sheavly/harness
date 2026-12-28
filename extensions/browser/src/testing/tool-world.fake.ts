import { runTool } from '@sheavly/core/tool/tool.helper';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { MAX_BROWSERS } from '../session/browser-sessions.constants.js';
import { BrowserFleet } from '../session/browser-fleet.service.js';
import { createBrowserTools } from '../tools/create-browser-tools.helper.js';
import { sessionWorld } from './session-world.fake.js';

/**
 * The browser tools over a fake driver, called as the loop calls a tool (`runTool`): what `call`
 * returns is the message the model reads. `problems` are the failures the tools turned into a
 * fixed message and reported.
 */
export function toolWorld(params: Parameters<typeof sessionWorld>[0] = {}) {
  const world = sessionWorld(params);
  const problems: unknown[] = [];
  // The one browser of the main session, which is where a call with no session of its own goes.
  const browsers = new BrowserFleet({
    main: world.owner,
    max: MAX_BROWSERS,
    create: () => world.sessions,
  });
  const tools = createBrowserTools({
    browsers,
    settings: world.gate.settings,
    onProblem: (caughtError) => problems.push(caughtError),
  });
  let calls = 0;
  const call = (name: string, input: Record<string, unknown> = {}, signal?: AbortSignal) => {
    calls += 1;

    return runTool({
      tools,
      signal: signal ?? new AbortController().signal,
      call: {
        id: callIdSchema.parse(`call-${calls}`),
        name,
        input: { description: 'a test call', ...input },
      },
    });
  };
  /** The page of the one browser, once a call has opened it. */
  const page = () => world.driver.browsers[0]!.page;

  return { ...world, tools, call, page, toolProblems: problems };
}

/** A tool world whose browser is open on a page, as every tool but the first needs. */
export async function openToolWorld() {
  const world = toolWorld();

  await world.call('browser_open', { url: 'https://example.com/start' });

  return world;
}
