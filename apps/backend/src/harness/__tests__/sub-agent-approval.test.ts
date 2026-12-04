import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { TreeApproval } from '@sheavly/client/approvals/approvals.types';
import { watchTreeApprovals } from '@sheavly/client/approvals/watch-tree-approvals.helper';
import { fakeFetch } from '@sheavly/testing/fetch/fake-fetch.fake';
import { until } from '@sheavly/testing/wait/until.fake';
import type { ApprovalId } from '@sheavly/protocol/approval/approval.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { testBackend } from '../../testing/backend.fake.js';
import { ranPrompt } from '../../testing/channel-run.fake.js';
import { readSubAgentChannel } from '../../testing/main-channel.fake.js';
import { seedFakeModel } from '../../testing/seed-model.fake.js';
import { untilSettled } from '../../testing/settled.fake.js';

type ModelInput = {
  role?: string;
  type?: string;
  content?: string | { type: string; text: string }[];
}[];
type TestBackend = ReturnType<typeof testBackend>;

/** The parent starts one sub-agent; the sub-agent runs a command that needs approval. */
function scriptedModel(): typeof globalThis.fetch {
  return async (input, init) => {
    const body = JSON.parse(await new Request(input, init).text()) as { input: ModelInput };
    const content = body.input.find((item) => item.role === 'user')?.content;
    const task = Array.isArray(content) ? content.map((block) => block.text).join('') : content;
    const resumed = body.input.some((item) => item.type === 'function_call_output');
    const call = (name: string, args: Record<string, string>) =>
      fakeFetch([
        {
          type: 'response.output_item.done',
          item: {
            type: 'function_call',
            call_id: `${name}-call`,
            name,
            arguments: JSON.stringify({ description: 'Step', ...args }),
          },
        },
      ]).fetch(input, init);
    const say = (delta: string) =>
      fakeFetch([{ type: 'response.output_text.delta', delta }]).fetch(input, init);

    if (task === 'SUB_TASK') {
      return resumed ? say('sub-agent done') : call('run_command', { command: 'echo approved' });
    }

    return resumed
      ? say('parent done')
      : call('start_agent', { title: 'Helper', task: 'SUB_TASK' });
  };
}

let base = '';
let backend: TestBackend | undefined;

/** A backend whose model starts the helper, in a fresh folder, with a conversation open. */
async function openConversation(): Promise<{ client: TestBackend['client']; id: ConversationId }> {
  base = await mkdtemp(path.join(tmpdir(), 'sub-agent-approval-'));
  const workspace = path.join(base, 'project');

  await mkdir(workspace);
  backend = testBackend({ home: path.join(base, 'home'), workspace, fetch: scriptedModel() });
  await seedFakeModel(backend);

  const { id } = await backend.client.call('startConversation', { body: {} });

  return { client: backend.client, id };
}

/**
 * Sends the prompt and reads its run to the end: what the main agent's run said, and, once
 * everything has settled, the sub-agent's whole channel.
 */
async function runPrompt(params: { client: TestBackend['client']; id: ConversationId }) {
  const ran = await ranPrompt({ ...params, text: 'Run the helper' });

  if (!backend) return { ran, child: [] };

  // The prompt ends when the main model finishes; the sub-agent's command still runs, so what it
  // did is read from its own channel once everything has settled.
  const live = backend.conversations.get(params.id);

  await untilSettled(live);
  await live.harness.nodeChannels?.flush();

  return { ran, child: await readSubAgentChannel(params) };
}

afterEach(async () => {
  await backend?.conversations.closeAll();
  backend = undefined;
  if (base) await rm(base, { recursive: true, force: true });
});

describe('a sub-agent that needs the user to approve a command', () => {
  it('asks over the tree naming the sub-agent, waits for the answer, then runs the command', async () => {
    const { client, id } = await openConversation();
    const stop = new AbortController();
    const heard: TreeApproval[] = [];
    const gone: ApprovalId[] = [];

    const { ended } = await watchTreeApprovals({
      client,
      id,
      signal: stop.signal,
      onApproval: (approval) => {
        heard.push(approval);

        // The user answers once the question is on screen, as the terminal does.
        void client.send('answerApproval', {
          id,
          approval: approval.request.id,
          body: { response: { decision: 'approve' } },
        });
      },
      onGone: (approval) => gone.push(approval),
    });

    const { ran, child } = await runPrompt({ client, id });

    await until(() => gone.length === 1);
    stop.abort();
    await ended;

    const [asked] = heard;

    // Named for the UI, and the node is there too, for one that renders it its own way.
    expect(heard).toHaveLength(1);
    expect(asked?.asker).toMatchObject({ title: 'Helper', kind: 'agent' });
    expect(asked?.asker?.parent).toBeDefined();
    expect(asked?.node).toBe(asked?.asker?.id);
    expect(asked?.request).toMatchObject({ tool: 'run_command', command: 'echo approved' });
    expect(gone).toEqual([asked?.request.id]);

    // It waited for the answer instead of being refused, then ran: the call, on the sub-agent's
    // channel, holds the command's output.
    const command = child.find((entry) => entry.type === 'item' && entry.item.kind === 'tool_call');

    expect(JSON.stringify(command)).toContain('approved');
    expect(JSON.stringify(command)).toContain('"isError":false');
    expect(JSON.stringify([...ran, ...child])).not.toContain("needs the user's approval");
  });

  it('does not let another conversation answer an approval that waits in this one', async () => {
    const { client, id } = await openConversation();
    const other = await client.call('startConversation', { body: {} });
    const stop = new AbortController();
    const asked = Promise.withResolvers<ApprovalId>();

    const { ended } = await watchTreeApprovals({
      client,
      id,
      signal: stop.signal,
      onApproval: ({ request }) => asked.resolve(request.id),
    });

    const running = runPrompt({ client, id });
    const approval = await asked.promise;
    const answer = { decision: 'approve' } as const;

    // Each conversation has its own registry, so its id is unknown to the other one.
    await expect(
      client.send('answerApproval', { id: other.id, approval, body: { response: answer } }),
    ).rejects.toMatchObject({ code: 'unknown_approval' });

    // The command still waits, and the conversation it belongs to can answer it.
    await client.send('answerApproval', { id, approval, body: { response: answer } });
    expect(JSON.stringify(await running)).not.toContain("needs the user's approval");
    stop.abort();
    await ended;
  });

  it('refuses the sub-agent’s command at once when no UI answers approvals', async () => {
    const run = await runPrompt(await openConversation());

    expect(JSON.stringify(run)).toContain("needs the user's approval");
  });
});
