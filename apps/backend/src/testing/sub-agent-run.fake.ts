import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach } from 'vitest';
import type { Model } from '@sheavly/protocol/model/model.types';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { StreamEntry } from '@sheavly/protocol/stream/stream.types';
import { fakeFetch } from '@sheavly/testing/fetch/fake-fetch.fake';
import { testBackend } from './backend.fake.js';
import { ranPrompt } from './channel-run.fake.js';
import { modelRequest } from './model-request.fake.js';
import { seedModel } from './seed-model.fake.js';
import { untilSettled } from './settled.fake.js';
import { streamedRun } from './stream-route.fake.js';

/** The first prompt of a run, and the task its main agent gives the sub-agent it starts. */
const FIRST = 'Inspect the project';
const CHILD_TASK = 'READER_TASK';

/** What a model call reports of its tokens, as the provider's API words it, and the model's price. */
type RunOptions = {
  /** The `usage` of each model response, as the responses API sends it (tokens, cache details). */
  usage?: object;
  /** What the model costs, USD per million tokens: a call is then priced from what it reported. */
  pricing?: NonNullable<Model['pricing']>;
};

const text = (delta: string) => ({ type: 'response.output_text.delta', delta });
const call = (params: { id: string; name: string; input: object }) => ({
  type: 'response.output_item.done',
  item: {
    type: 'function_call',
    call_id: params.id,
    name: params.name,
    arguments: JSON.stringify(params.input),
  },
});

/**
 * Test-only: the model of the run: the first prompt makes the main agent say a few words (three
 * deltas) and start a sub-agent; the sub-agent waits for `release`, then reports its status and says
 * it is done; what follows for the main agent (the report that wakes it) is answered in a few words.
 * The sub-agent waiting is what makes the main agent's first run end before the report, so the run
 * the report wakes is a second one, whatever the timing: four model calls in all, the main agent's
 * two and the sub-agent's two. Each reports `usage`.
 */
function scriptedModel(params: {
  release: Promise<undefined>;
  usage: object;
}): typeof globalThis.fetch {
  const completed = { type: 'response.completed', response: { usage: params.usage } };
  let childCalls = 0;
  let mainCalls = 0;

  return async (input, init) => {
    const { task } = await modelRequest(input, init);

    if (task === CHILD_TASK) {
      await params.release;
      childCalls += 1;

      return fakeFetch(
        childCalls === 1
          ? [call({ id: 'r1', name: 'report_status', input: { status: 'reading' } }), completed]
          : [text('Child finished.'), completed],
      ).fetch(input, init);
    }

    mainCalls += 1;

    return fakeFetch(
      mainCalls === 1
        ? [
            text('Reading '),
            text('the '),
            text('notes. '),
            call({
              id: 'a1',
              name: 'start_agent',
              input: { description: 'Start a reader', title: 'Reader', task: CHILD_TASK },
            }),
            completed,
          ]
        : [text(`Main turn ${String(mainCalls)}.`), completed],
    ).fetch(input, init);
  };
}

/**
 * Test-only: the real backends a test opens for a run, each closed after the test with its folder
 * removed. Call it once in the test file. Closing a backend releases the sub-agent first: a test that
 * failed before it did would otherwise leave the sub-agent waiting, and the close would wait for it.
 */
export function useSubAgentRuns() {
  const opened: { base: string; close: () => Promise<void> }[] = [];

  afterEach(async () => {
    for (const { base, close } of opened.splice(0)) {
      await close();
      await rm(base, { recursive: true, force: true });
    }
  });

  /** A real backend over a folder made for the test, with the scripted model as its network. */
  async function openBackend(params: { gate: PromiseWithResolvers<undefined> } & RunOptions) {
    const base = await mkdtemp(path.join(tmpdir(), 'sub-agent-run-'));

    await mkdir(path.join(base, 'project'));

    const backend = testBackend({
      home: path.join(base, 'home'),
      workspace: path.join(base, 'project'),
      fetch: scriptedModel({
        release: params.gate.promise,
        usage: params.usage ?? { input_tokens: 100, output_tokens: 20 },
      }),
    });

    opened.push({
      base,
      close: () => {
        params.gate.resolve(undefined);

        return backend.conversations.closeAll();
      },
    });
    await seedModel({ backend, ...(params.pricing && { pricing: params.pricing }) });

    return { backend, base };
  }

  /** A conversation with nothing sent yet, on a backend whose sub-agent waits for `release()`. */
  async function begun(options: RunOptions) {
    const gate = Promise.withResolvers<undefined>();
    const { backend, base } = await openBackend({ gate, ...options });
    const id = conversationIdSchema.parse(
      (await backend.client.call('startConversation', { body: {} })).id,
    );

    return { backend, base, id, gate };
  }

  /** What a conversation whose first run has ended is: its nodes, found on the tree, and how to go on. */
  async function begunRun(run: Awaited<ReturnType<typeof begun>>) {
    const { backend, base, id, gate } = run;
    const tree = await backend.client.call('getTree', { id });
    const main = tree.nodes.find((node) => node.kind === 'agent' && node.parent === undefined);
    const child = tree.nodes.find((node) => node.kind === 'agent' && node.parent !== undefined);

    if (!main || !child) throw new Error('the conversation has no main agent and sub-agent');

    return {
      backend,
      /** The folder the backend lives in: its `home` and `project` are where another can reopen it. */
      base,
      id,
      main: main.id,
      child: child.id,
      release: () => gate.resolve(undefined),
    };
  }

  /**
   * A conversation whose first prompt has run to its end, read through the channels: the main agent
   * said its words and started a sub-agent, which waits for `release()`. The report that comes after
   * it wakes a second run.
   */
  async function started(options: RunOptions = {}) {
    const run = await begun(options);

    await ranPrompt({ client: run.backend.client, id: run.id, text: FIRST });

    return begunRun(run);
  }

  /**
   * `started` for the one test that compares a run's channel with what the conversation stream
   * takes for the same run: the first prompt is sent and read through that route, and `stream` is
   * the main agent's entries of it.
   */
  async function startedOnStream(options: RunOptions = {}) {
    const run = await begun(options);
    const stream: StreamEntry[] = [];

    for await (const { entry } of streamedRun({
      request: async (path, init) => run.backend.call(path, init),
      id: run.id,
      text: FIRST,
    })) {
      stream.push(entry);
    }

    return { ...(await begunRun(run)), stream };
  }

  /** Releases the sub-agent of `run` and waits until everything it started has settled and is stored. */
  async function settled<Run extends Awaited<ReturnType<typeof begunRun>>>(run: Run) {
    const live = run.backend.conversations.get(run.id);

    run.release();
    await untilSettled(live);
    await live.harness.nodeChannels?.flush();
    await live.harness.usageChannel?.flush();

    return run;
  }

  return {
    started,
    ranFirst: async (options: RunOptions = {}) => settled(await started(options)),
    ranFirstOnStream: async (options: RunOptions = {}) => settled(await startedOnStream(options)),
  };
}
