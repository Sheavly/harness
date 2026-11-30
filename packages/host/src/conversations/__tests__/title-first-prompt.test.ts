import { describe, expect, it } from 'vitest';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import type { SendPromptRequest } from '@sheavly/protocol/server/server.types';
import { say, scriptedConversations } from '../../testing/conversations.fake.js';
import { idle, runningFirst } from '../../testing/held-conversations.fake.js';
import { everywhere, titlesOf } from '../../testing/titles.fake.js';
import { DEFAULT_CONVERSATION_TITLE } from '../conversations.constants.js';

const ESC = '\u001b';

/** A kept conversation on a model that always says "ok", and a way to send it a prompt. */
function kept(params: { withSkills?: boolean } = {}) {
  const store = new MemoryConversationStore();
  const { conversations, sent } = scriptedConversations({
    store,
    title: DEFAULT_CONVERSATION_TITLE,
    replies: Array.from({ length: 6 }, () => say('ok')),
    ...params,
  });
  const prompt = async (id: Parameters<typeof conversations.send>[0]['id'], text: string) => {
    await collect((await conversations.send({ id, prompt: { text } })).events);
  };

  return { store, conversations, sent, prompt };
}

describe('a new conversation’s title', () => {
  it('is "Conversation" until a prompt, in every place it is read', async () => {
    const { conversations } = kept();
    const id = await conversations.start();

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('Conversation'));
  });

  it('is the first prompt, set on the session and the stored index', async () => {
    const { conversations, prompt } = kept();
    const id = await conversations.start();

    await prompt(id, 'Fix the failing login test');

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('Fix the failing login test'));
  });

  it('is set once: a later prompt does not change it', async () => {
    const { conversations, prompt } = kept();
    const id = await conversations.start();

    await prompt(id, 'first question');
    await prompt(id, 'something else entirely');

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('first question'));
  });

  it('has no newline or escape sequence from the prompt, on either side', async () => {
    const { conversations, prompt } = kept();
    const id = await conversations.start();

    await prompt(id, `${ESC}[31mred${ESC}[0m title\u202e\nsecond line\nthird`);

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('red title'));
  });

  it('is cut at a word boundary to the cap', async () => {
    const { conversations, prompt } = kept();
    const id = await conversations.start();

    await prompt(id, Array.from({ length: 40 }, (_, index) => `w${String(index)}`).join(' '));

    const { session, stored } = await titlesOf({ conversations, id });

    expect(session).toBe(stored);
    expect(session?.length).toBeLessThanOrEqual(80);
    expect(session?.endsWith(' ')).toBe(false);
  });

  it('stays "Conversation" after a prompt of only control characters, and the next prompt titles it', async () => {
    const { conversations, prompt } = kept();
    const id = await conversations.start();

    await prompt(id, `${ESC}[0m\u0007\u200b`);

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('Conversation'));

    await prompt(id, 'a real prompt');
    await prompt(id, 'and another');

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('a real prompt'));
  });

  it('is what was typed for a prompt that ran a skill, not the skill’s expanded content', async () => {
    const { conversations, prompt, sent } = kept({ withSkills: true });
    const id = await conversations.start();

    await prompt(id, 'please /review the change');

    expect(sent[0]?.at(-1)?.content).toContain('[review]');
    expect(await titlesOf({ conversations, id })).toEqual(everywhere('please /review the change'));
  });

  it('is what was typed for a prompt of parts, with each skill as /name', async () => {
    const { conversations } = kept({ withSkills: true });
    const id = await conversations.start();
    const parts: SendPromptRequest = {
      parts: [
        { type: 'text', text: 'run ' },
        { type: 'skill', name: 'review' },
        { type: 'text', text: ' now' },
      ],
    };

    await collect((await conversations.send({ id, prompt: parts })).events);

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('run /review now'));
  });

  it('is /name for a prompt that is only a skill mention', async () => {
    const { conversations } = kept({ withSkills: true });
    const id = await conversations.start();

    await collect(
      (await conversations.send({ id, prompt: { parts: [{ type: 'skill', name: 'review' }] } }))
        .events,
    );

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('/review'));
  });

  it('is the first of two back-to-back prompts: the second, queued behind it, does not retitle', async () => {
    const { conversations, send, release, id } = await runningFirst({
      store: new MemoryConversationStore(),
    });

    expect(await send('second')).toMatchObject({ status: 'queued' });
    release(1);
    await idle({ conversations, id });

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('first'));
  });

  it('is the first when a second prompt is refused for overlapping it', async () => {
    const { conversations, send, release, id } = await runningFirst();

    await expect(conversations.send({ id, prompt: { text: 'overlapping' } })).rejects.toThrow();
    release(1);
    await idle({ conversations, id });
    await send('third');
    await idle({ conversations, id });

    expect((await titlesOf({ conversations, id })).listed).toBe('first');
  });
});

describe('a conversation that starts from messages', () => {
  const at = 1;
  const seeded: HistoryMessage[] = [
    { role: 'assistant', content: 'assistant speaks first', toolCalls: [], at },
    { role: 'user', content: 'the user’s first message\nwith a second line', at },
    { role: 'user', content: 'a later one', at },
  ];

  it('is titled from its first user message, not an assistant one', async () => {
    const { conversations } = kept();
    const id = await conversations.start({ messages: seeded });

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('the user’s first message'));
  });

  it('is not retitled by the next prompt', async () => {
    const { conversations, prompt } = kept();
    const id = await conversations.start({ messages: seeded });

    await prompt(id, 'a new prompt');

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('the user’s first message'));
  });

  it('stays "Conversation" when it has no user message, and the first prompt titles it', async () => {
    const { conversations, prompt } = kept();
    const id = await conversations.start({
      messages: [{ role: 'assistant', content: 'only me', toolCalls: [], at }],
    });

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('Conversation'));

    await prompt(id, 'the first real prompt');
    await prompt(id, 'a later prompt');

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('the first real prompt'));
  });

  it('stays "Conversation" when its first user message cleans to nothing, until a prompt', async () => {
    const { conversations, prompt } = kept();
    const id = await conversations.start({
      messages: [{ role: 'user', content: `${ESC}[0m\u0007\u200b`, at }],
    });

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('Conversation'));

    await prompt(id, 'the first real prompt');

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('the first real prompt'));
  });

  it('is titled from what the user typed when that message ran skills', async () => {
    const { conversations } = kept();
    const id = await conversations.start({
      messages: [
        {
          role: 'user',
          content: '[review]\nexpanded skill text',
          parts: [{ type: 'skill', name: 'review' }],
          at,
        },
      ],
    });

    expect(await titlesOf({ conversations, id })).toEqual(everywhere('/review'));
  });
});
