import { expect, vi } from 'vitest';
import { z } from 'zod';
import type { createClient } from '@sheavly/client/client/client.helper';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { storedConversationSchema } from '@sheavly/protocol/store/store.validator';
import type { useFinderScenarios } from './finder-scenarios.fake.js';

type Client = ReturnType<typeof createClient>;

const rowsSchema = z.array(
  z.object({ id: z.string(), title: z.string(), state: z.string(), updatedAt: z.number() }),
);

/** The rows `list --json` printed, parsed: fails when it is not an array of them. */
export function listedRows(out: string) {
  return rowsSchema.parse(JSON.parse(out));
}

/**
 * Test-only: makes a conversation on a real server through its API, the way another front end
 * would. It sends `text` (the first prompt, so the conversation's title), waits until the fake
 * model's `reply` is in its history, so the conversation has stored something at its own time, and
 * ends it when `close` is true, which leaves it stored; otherwise it stays running.
 */
async function converse(params: {
  client: Client;
  workspace: string;
  reply: string;
  text: string;
  close: boolean;
}): Promise<ConversationId> {
  const { client, workspace, reply, text, close } = params;
  const { id } = await client.call('startConversation', { body: { workspace } });

  await client.call('sendPrompt', { id, body: { text } });
  await vi.waitFor(
    async () => {
      expect(JSON.stringify(await client.call('getMessages', { id }))).toContain(reply);
    },
    { timeout: 30_000 },
  );

  if (close) await client.send('closeConversation', { id });

  return id;
}

/**
 * Two stored conversations (the older made first) and a running one made last, titled by their
 * first prompts: `the older conversation`, `the newer conversation`, `the running conversation`.
 * It starts the server with its fake model first, and returns the client, the model and the ids.
 */
export async function seedThree(scenarios: ReturnType<typeof useFinderScenarios>) {
  const { client, model, server } = await scenarios.serverWithModel();
  const workspace = scenarios.cli.folders().project;
  const make = (text: string, close: boolean) =>
    converse({ client, workspace, reply: model.reply, text, close });
  const older = await make('the older conversation', true);
  const newer = await make('the newer conversation', true);
  const running = await make('the running conversation', false);

  return { client, server, older, newer, running };
}

/** A stored-listing entry for a pure test: the server's own schema fills in what a test leaves out. */
export function listedConversation(fields: {
  id: string;
  title?: string;
  status?: 'open' | 'closed' | 'interrupted';
  at?: number;
}) {
  const { id, title = 'A conversation', status = 'closed', at = 1_000 } = fields;

  return storedConversationSchema.parse({
    id,
    title,
    modelId: '11111111-1111-4111-8111-111111111111',
    effort: 'medium',
    workspace: '/work',
    profile: '22222222-2222-4222-8222-222222222222',
    status,
    startedAt: at,
    updatedAt: at,
  });
}
