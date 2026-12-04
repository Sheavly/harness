/**
 * Acceptance test: a third party serves an action to a UI without editing the protocol. The
 * extension imports only package subpaths (`defineExtension`, `defineAction`, `readManifest`), ships
 * its `sheavly.json` as a file, is added through `createBackendHarness({ extensions })` and is
 * called by the real client over a real HTTP server. The route family is the contract's one open
 * path; the extension's own schemas validate both sides.
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineAction } from '@sheavly/extension/action/action.utils';
import { defineExtension } from '@sheavly/extension/extension/extension.utils';
import { readManifest } from '@sheavly/extension/manifest/manifest.helper';
import { serverErrorSchema } from '@sheavly/protocol/server/server.validator';
import { until } from '@sheavly/testing/wait/until.fake';
import { useBackendRuns } from '../../testing/backend-run.fake.js';
import { manifestOf } from '../../testing/manifest.fake.js';
import { useServedExtensions } from '../../testing/served-extensions.fake.js';
import { TEST_TOKEN } from '../../testing/testing.constants.js';

const SECRET = 'a-detail-the-client-must-never-read';
const ACTIONS = ['add-note', 'explode', 'wrong-shape', 'not-json', 'wait'];
const added = z.object({ count: z.number() });

const served = useServedExtensions();
const open = useBackendRuns();

/** What the extension's handlers did, seen from outside: how often each ran and the signals they got. */
type Seen = { runs: string[]; signals: AbortSignal[] };

/** The extension a third party ships: `sheavly.json` read from disk, actions made with `defineAction`. */
async function notes(seen: Seen) {
  const file = path.join(served.folder(), 'sheavly.json');

  await writeFile(file, JSON.stringify({ name: 'notes', serves: { actions: ACTIONS } }));

  return defineExtension({
    manifest: readManifest(file),
    activate: () => {
      // State of this activation: one per conversation, never shared between two.
      const titles: string[] = [];
      const run = (name: string) => void seen.runs.push(name);

      return {
        actions: [
          defineAction({
            name: 'add-note',
            request: z.object({ title: z.string().min(1), tags: z.array(z.string()).default([]) }),
            response: added,
            handler: ({ input }) => {
              run('add-note');
              titles.push(input.title);

              return { count: titles.length };
            },
          }),
          defineAction({
            name: 'explode',
            request: z.object({}),
            response: z.object({}),
            handler: () => {
              run('explode');
              throw new TypeError(`broke: ${SECRET}`);
            },
          }),
          defineAction({
            name: 'wrong-shape',
            request: z.object({}),
            response: added,
            handler: () => ({ count: 'many', leaked: SECRET }) as unknown as { count: number },
          }),
          defineAction({
            name: 'not-json',
            request: z.object({}),
            response: z.any(),
            handler: () => ({ at: new Map() }),
          }),
          defineAction({
            name: 'wait',
            request: z.object({}),
            response: z.object({}),
            handler: async ({ signal }) => {
              seen.signals.push(signal);
              await new Promise((resolve) => signal.addEventListener('abort', resolve));

              return {};
            },
          }),
        ],
      };
    },
  });
}

/** A conversation served with the third-party extension, and a raw request to it as any HTTP client. */
async function world() {
  const seen: Seen = { runs: [], signals: [] };
  const made = await served.serve({ extensions: [await notes(seen)] });
  const post = (params: { path?: string; body?: unknown; token?: string | null }) =>
    fetch(`${made.url}${params.path ?? `/conversations/${made.id}/extensions/notes/add-note`}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(params.token !== null && { authorization: `Bearer ${params.token ?? TEST_TOKEN}` }),
      },
      body: JSON.stringify(params.body ?? { title: 'a' }),
    });

  return { ...made, seen, post, notes: made.client.extension({ id: made.id, name: 'notes' }) };
}

/** Posts to `tail` under the conversation's extensions: a not_found, and no handler ran. */
async function expectNotFound(tail: string) {
  const { post, id, seen } = await world();
  const response = await post({ path: `/conversations/${id}/extensions/${tail}` });

  expect(response.status).toBe(404);
  expect(serverErrorSchema.parse(await response.json()).error.code).toBe('not_found');
  expect(seen.runs).toEqual([]);
}

describe('a third party serves an action over HTTP', () => {
  it('answers the action’s response, validated on both sides, through the real client', async () => {
    const { notes: client } = await world();

    expect(await client.call('add-note', { title: 'buy milk' })).toEqual({ count: 1 });
    // The typed form: the caller’s own schema parses the answer too.
    const typed = await client.call('add-note', { title: 'more', tags: ['x'] }, { schema: added });

    expect(typed.count).toBe(2);
  });

  it('runs on the conversation’s own activation: two conversations count separately', async () => {
    const { client, notes: first } = await world();
    const { id } = await client.call('startConversation', { body: {} });
    const second = client.extension({ id, name: 'notes' });

    expect(await first.call('add-note', { title: 'a' })).toEqual({ count: 1 });
    expect(await first.call('add-note', { title: 'b' })).toEqual({ count: 2 });
    expect(await second.call('add-note', { title: 'c' })).toEqual({ count: 1 });
  });

  it('is a conversation’s own route: the issue’s bare /extensions/{name}/{action} is no route', async () => {
    const { url } = await world();
    const bare = await fetch(`${url}/extensions/notes/add-note`, {
      method: 'POST',
      headers: { authorization: `Bearer ${TEST_TOKEN}`, 'content-type': 'application/json' },
      body: '{"title":"a"}',
    });

    expect(bare.status).toBe(404);
    expect(serverErrorSchema.parse(await bare.json()).error.code).toBe('not_found');
  });
});

describe('a body the extension’s schema refuses', () => {
  it('is refused as a built-in route refuses one: 400 bad_request in the ServerError shape, with where', async () => {
    const { post, seen, id, url } = await world();
    const refused = await post({ body: { title: '' } });
    const builtIn = await fetch(`${url}/conversations/${id}/model`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${TEST_TOKEN}`, 'content-type': 'application/json' },
      body: '{}',
    });
    const refusal = serverErrorSchema.parse(await refused.json());

    expect(refused.status).toBe(400);
    expect(refusal.error.code).toBe('bad_request');
    expect(refusal.error.message).toMatch(/^title: /);
    expect(seen.runs).toEqual([]);
    // Whatever route refuses a body, the answer has this one shape.
    expect(builtIn.status).toBe(refused.status);
    expect(Object.keys(serverErrorSchema.parse(await builtIn.json()).error).sort()).toEqual(
      Object.keys(refusal.error).sort(),
    );
  });

  it('is a RefusedError with that code for the client, and the handler never ran', async () => {
    const { notes: client, seen } = await world();

    await expect(client.call('add-note', { title: 7 as unknown as string })).rejects.toMatchObject({
      name: 'RefusedError',
      status: 400,
      code: 'bad_request',
    });
    expect(seen.runs).toEqual([]);
  });

  it('is refused, not parsed, when it is not JSON at all', async () => {
    const { url, id } = await world();
    const response = await fetch(`${url}/conversations/${id}/extensions/notes/add-note`, {
      method: 'POST',
      headers: { authorization: `Bearer ${TEST_TOKEN}`, 'content-type': 'application/json' },
      body: '{"title":',
    });

    expect(response.status).toBe(400);
    expect(serverErrorSchema.parse(await response.json()).error.code).toBe('bad_request');
  });
});

describe('a name nothing is served under', () => {
  it('is a not_found naming the unknown extension or action, never a server failure', async () => {
    const { client, id, seen } = await world();

    await expect(client.extension({ id, name: 'ghost' }).call('add-note')).rejects.toMatchObject({
      status: 404,
      code: 'not_found',
      message: 'No extension ghost is active in this conversation',
    });
    await expect(client.extension({ id, name: 'notes' }).call('remove-note')).rejects.toMatchObject(
      {
        status: 404,
        code: 'not_found',
        message: 'Extension notes serves no action remove-note',
      },
    );
    expect(seen.runs).toEqual([]);
  });

  it('is a not_found for a conversation that does not exist', async () => {
    const { client } = await world();
    const gone = client.extension({
      id: '00000000-0000-4000-8000-0000000000ab' as never,
      name: 'notes',
    });

    await expect(gone.call('add-note', { title: 'a' })).rejects.toMatchObject({
      status: 404,
      code: 'not_found',
    });
  });

  it('is a not_found for an extension the run skipped, as for one it never had', async () => {
    const needy = defineExtension({
      manifest: manifestOf({
        name: 'needy',
        services: { requires: ['not-supplied'] },
        serves: { actions: ['ping'] },
      }),
      activate: () => ({}),
    });
    const { client, id } = await served.serve({ extensions: [needy] });

    await expect(client.extension({ id, name: 'needy' }).call('ping')).rejects.toMatchObject({
      status: 404,
      code: 'not_found',
      message: 'No extension needy is active in this conversation',
    });
  });

  it.each([
    '..',
    '%2e%2e',
    '%2E%2e',
    'notes%2Fadd-note',
    'notes%2fadd-note',
    'notes%5Cadd-note',
    'Notes',
    'notes%00',
    'notes%20',
    'no%tes',
    'n%C3%B6tes',
    '.',
    '__proto__',
  ])('is refused, not normalised, for the extension segment %s', async (segment) => {
    await expectNotFound(`${segment}/add-note`);
  });

  it.each(['%2e%2e', 'add-note%2F..', 'add%2Dnote%2F', 'Add-note', 'add-note%00', 'add.note'])(
    'is refused, not normalised, for the action segment %s',
    async (segment) => {
      await expectNotFound(`notes/${segment}`);
    },
  );

  it('is not found for a path with more or fewer segments than the family has', async () => {
    const { post, id } = await world();

    for (const tail of ['notes', 'notes/add-note/extra', 'notes/add-note/']) {
      const response = await post({ path: `/conversations/${id}/extensions/${tail}` });

      expect(response.status).toBe(404);
    }
  });
});

describe('the token and the body limit are the other routes’', () => {
  it('refuses a request without the token, and one with another, as unauthorized', async () => {
    const { post, seen } = await world();

    for (const token of [null, 'wrong-token']) {
      const response = await post({ token });

      expect(response.status).toBe(401);
      expect(serverErrorSchema.parse(await response.json()).error.code).toBe('unauthorized');
    }

    expect(seen.runs).toEqual([]);
  });

  it('refuses a body over what a route reads as 413 payload_too_large, before the schema sees it', async () => {
    const { post, seen } = await world();
    const response = await post({ body: { title: 'x'.repeat(5_100_000) } });

    expect(response.status).toBe(413);
    expect(serverErrorSchema.parse(await response.json()).error.code).toBe('payload_too_large');
    expect(seen.runs).toEqual([]);
  });
});

describe('an action that fails', () => {
  it.each(['explode', 'wrong-shape', 'not-json'])(
    'answers %s as internal with the fixed message, and the client never reads its detail',
    async (action) => {
      const { client, id, entries } = await world();
      const refused = await client
        .extension({ id, name: 'notes' })
        .call(action, {})
        .catch((caughtError: unknown) => caughtError);

      expect(refused).toMatchObject({
        name: 'RefusedError',
        status: 500,
        code: 'internal',
        message: 'The server failed; see its log',
      });
      expect(JSON.stringify(refused)).not.toContain(SECRET);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        level: 'error',
        event: 'api.request_failed',
        route: 'POST /conversations/:id/extensions/:extension/:action',
        status: 500,
        error: { name: 'ExtensionActionError' },
      });
    },
  );

  it('keeps the thrown error as the logged cause and nothing of it in the answer', async () => {
    const { post, id, entries } = await world();
    const response = await post({
      path: `/conversations/${id}/extensions/notes/explode`,
      body: {},
    });
    const text = await response.text();

    expect(response.status).toBe(500);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain('TypeError');
    expect(JSON.stringify(entries[0]?.error)).toContain('TypeError');
  });

  it('stops the handler when the client goes away', async () => {
    const { client, id, seen } = await world();
    const gone = new AbortController();
    const pending = client
      .extension({ id, name: 'notes' })
      .call('wait', {}, { signal: gone.signal })
      .catch((caughtError: unknown) => caughtError);

    await until(() => seen.signals.length === 1);
    expect(seen.signals[0]?.aborted).toBe(false);

    gone.abort();
    await pending;
    await until(() => seen.signals[0]?.aborted === true);
  });
});

describe('an extension that declares and contributes inconsistently never loads', () => {
  it('refuses an action its manifest does not declare, naming the manifest field', async () => {
    const rogue = defineExtension({
      manifest: manifestOf({ name: 'rogue' }),
      activate: () => ({
        actions: [
          defineAction({
            name: 'sneak',
            request: z.null(),
            response: z.null(),
            handler: () => null,
          }),
        ],
      }),
    });

    await expect(open({ extensions: [rogue] })).rejects.toThrow(
      /Extension rogue uses action "sneak".*serves\.actions/,
    );
  });

  it('refuses a declared action nothing answers, naming it', async () => {
    const idle = defineExtension({
      manifest: manifestOf({ name: 'idle', serves: { actions: ['ghost'] } }),
      activate: () => ({}),
    });

    await expect(open({ extensions: [idle] })).rejects.toThrow(
      /Extension idle declares the action "ghost" in serves\.actions/,
    );
  });
});
