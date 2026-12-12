import path from 'node:path';
import { afterEach } from 'vitest';
import { serverErrorSchema } from '@sheavly/protocol/server/server.validator';
import type { TreeView } from '@sheavly/protocol/tree/tree.types';
import { fakeFetch } from '@sheavly/testing/fetch/fake-fetch.fake';
import { testBackend } from './backend.fake.js';
import { oldestFormConversation } from './oldest-form-conversation.fake.js';
import { preChannelConversation } from './pre-channel-conversation.fake.js';
import { useSubAgentRuns } from './sub-agent-run.fake.js';
import { FRESH_ANSWER } from './testing.constants.js';

/** A model that answers every call with `FRESH_ANSWER`, as the provider's API words it. */
const answering: typeof globalThis.fetch = async (input, init) =>
  fakeFetch([
    { type: 'response.output_text.delta', delta: FRESH_ANSWER },
    { type: 'response.completed', response: { usage: { input_tokens: 1, output_tokens: 1 } } },
  ]).fetch(input, init);

/**
 * Test-only: the conversations a test of a reopened pre-channel conversation makes, each backend
 * closed after the test. Call it once in the test file. `reopened` runs a conversation in the form
 * the releases before the channel layout left it (`oldest`: the oldest of them, one `history.json`
 * and kindless tasks), and reopens it through `POST /stored-conversations/{id}/reopen` on a new
 * backend over the same folders, which is what `--resume` does.
 */
export function useReopenedPreChannel() {
  const runs = useSubAgentRuns();
  const backends: { conversations: { closeAll: () => Promise<void> } }[] = [];

  afterEach(async () => {
    for (const backend of backends.splice(0)) await backend.conversations.closeAll();
  });

  /** A new backend over `home` and `project`, closed after the test. */
  function backendOn(params: { home: string; project: string }) {
    const backend = testBackend({
      home: params.home,
      workspace: params.project,
      fetch: answering,
    });

    backends.push(backend);

    return backend;
  }

  /** A new backend over `home` and `project`, with conversation `id` reopened on it. */
  async function reopenedOn(params: { home: string; project: string; id: string }) {
    const backend = backendOn(params);
    const response = await backend.call(`/stored-conversations/${params.id}/reopen`, {
      method: 'POST',
    });
    const tree = await backend.client.call('getTree', { id: params.id });

    return { backend, status: response.status, tree, nodes: nodesOf(tree.nodes) };
  }

  return {
    /** A new backend over `home` and `project` (its folders), closed after the test: a new process. */
    backendOn,
    /** The conversation as the earlier releases left it, with a new backend over its folders that has not opened it. */
    async unopened(params: { oldest: boolean }) {
      const world = await preChannelConversation({ run: await runs.ranFirst() });

      if (params.oldest) await oldestFormConversation({ world });

      return { world, backend: backendOn(world) };
    },

    async reopened(params: { oldest: boolean; beforeReopen?: (folder: string) => Promise<void> }) {
      const world = await preChannelConversation({ run: await runs.ranFirst() });

      if (params.oldest) await oldestFormConversation({ world });

      await params.beforeReopen?.(world.conversation);

      return { world, ...(await reopenedOn(world)) };
    },

    /** The same run, kept with channels as this release keeps it, closed and reopened the same way. */
    async reopenedNative() {
      const run = await runs.ranFirst();

      await run.backend.conversations.close(run.id);

      const home = path.join(run.base, 'home');

      return {
        world: { id: run.id, home },
        ...(await reopenedOn({ home, project: path.join(run.base, 'project'), id: run.id })),
      };
    },
  };
}

/** The nodes of a reopened conversation's tree, by what they are in it. */
function nodesOf(nodes: TreeView['nodes']) {
  const agents = nodes.filter((node) => node.kind === 'agent');
  const roots = agents.filter((node) => node.parent === undefined);

  return {
    /** The new main agent: the last root the tree lists. */
    main: roots.at(-1),
    /** The main agent of the earlier life. */
    earlierMain: roots[0],
    child: agents.find((node) => node.parent !== undefined),
    commands: nodes.filter((node) => node.kind === 'command'),
  };
}

/** The status and error code a refused call answered. */
export async function refusalOf(response: Response) {
  return {
    status: response.status,
    code: serverErrorSchema.parse(await response.json()).error.code,
  };
}
