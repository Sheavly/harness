import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';
import { BrowserSessions } from '../session/browser-sessions.service.js';
import type { ActionContext } from '../session/browser-sessions.types.js';
import { decision, openTestGate, testCallId } from './approvals.fake.js';
import { FakeDriver } from './driver.fake.js';

/**
 * One session of the browser over a fake driver and a real task registry, with the user's
 * answers given by `answer` (approve by default). `made` and `removed` are the profile folders
 * the session asked for and gave back.
 */
export function sessionWorld(
  params: {
    answer?: Parameters<typeof openTestGate>[0]['answer'];
    allowed?: readonly string[];
    failRemoval?: boolean;
    canAsk?: boolean;
    blocked?: readonly string[];
    blockThirdParty?: boolean;
    ask?: boolean;
    /** The place the browser takes; none is limited by default. */
    takeSlot?: () => () => void;
    /** The registry its work starts in, for a test that makes starting fail. */
    tasks?: TaskRegistry;
  } = {},
) {
  const tasks = params.tasks ?? new TaskRegistry();
  const driver = new FakeDriver();
  const gate = openTestGate({
    answer: params.answer ?? (() => decision('allow_session')),
    ...(params.allowed && { allowed: params.allowed }),
    ...(params.canAsk !== undefined && { canAsk: params.canAsk }),
    ...(params.blocked && { blocked: params.blocked }),
    ...(params.blockThirdParty !== undefined && { blockThirdParty: params.blockThirdParty }),
    ...(params.ask !== undefined && { ask: params.ask }),
  });
  const owner = sessionIdSchema.parse('main');
  const made: string[] = [];
  const removed: string[] = [];
  const problems: unknown[] = [];
  const sessions = new BrowserSessions({
    driver,
    tasks,
    gate: gate.gate,
    settings: gate.settings,
    ownerSession: owner,
    takeSlot: params.takeSlot ?? (() => () => undefined),
    sandbox: true,
    closeGraceMs: 25,
    requestTimeoutMs: 1000,
    maxResponseBytes: 1000,
    findExecutable: async (configured) => configured || '/fake/chrome',
    makeProfileDir: async () => {
      made.push(`/fake/profile-${made.length}`);

      return made[made.length - 1] ?? '';
    },
    removeProfileDir: async (dir) => {
      if (params.failRemoval) {
        throw new Error('the folder is busy');
      }

      removed.push(dir);
    },
    onProblem: (caughtError) => problems.push(caughtError),
  });
  const context = (signal = new AbortController().signal): ActionContext => ({
    tool: 'browser_open',
    callId: testCallId(),
    signal,
  });
  const visit = (url: string, signal?: AbortSignal) =>
    sessions.act({
      context: context(signal),
      run: (page) => page.goto({ url, signal: context().signal }),
    });

  return { tasks, driver, gate, sessions, owner, made, removed, problems, context, visit };
}
