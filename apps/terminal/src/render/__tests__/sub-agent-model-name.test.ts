import { describe, expect, it } from 'vitest';
import { modelIdSchema } from '@sheavly/protocol/model/model.validator';
import { feedItems } from '../../chat/testing/feed-items.fake.js';
import { itemFeed } from '../../testing/item-feed.fake.js';
import { itemRenderer } from '../../testing/item-renderer.fake.js';
import { createChatLook } from '../chat-look.utils.js';
import { logLook } from '../log-look.utils.js';
import { ModelNames } from '../model-names.service.js';
import { MAX_CARD_MODEL_CHARS } from '../render.constants.js';

const SONNET = modelIdSchema.parse('7c2d8e41-5a6b-4f19-8b03-1d9e6a2f4c55');
const feed = feedItems();
const AGENT = { node: 'worker', title: 'Review', modelId: SONNET } as const;

/** The names a conversation gives its models: just the one the agent runs on. */
function names(name: string): ModelNames {
  const known = new ModelNames();

  known.fill([{ id: SONNET, name }]);

  return known;
}

describe('the model on a sub-agent’s card in the chat look', () => {
  it('is a small text after “started”, naming the model and never its id', () => {
    const { hear, out } = itemRenderer(createChatLook(), names('Sonnet 5.5'));

    hear(feed.card('started', AGENT));

    expect(out()).toBe('◆ Review started · Sonnet 5.5\n');
    expect(out()).not.toContain(SONNET);
  });

  it('is on the running row of a sub-agent started in the background', () => {
    const { hear, out } = itemRenderer(createChatLook(), names('Sonnet 5.5'));
    const launch = itemFeed.toolDone({
      n: 3,
      callId: 'c3',
      name: 'start_agent',
      description: 'Start a reviewer',
      launched: true,
      taskId: 't1',
    });

    hear(feed.card('started', { ...AGENT, spawnedBy: 'c3' }), launch);

    expect(out()).toBe('◆ Review · running as t1 · Sonnet 5.5\n');
  });

  it('is left out when the conversation does not list the model, so an id is never shown', () => {
    const { hear, out } = itemRenderer(createChatLook(), new ModelNames());

    hear(feed.card('started', AGENT));

    expect(out()).toBe('◆ Review started\n');
  });

  it('is left out when the screen has no names at all', () => {
    const { hear, out } = itemRenderer(createChatLook());

    hear(feed.card('started', AGENT));

    expect(out()).toBe('◆ Review started\n');
  });

  it('is cut to a small text and shown as one line, whatever the name holds', () => {
    const { hear, out } = itemRenderer(
      createChatLook(),
      names(`${'x'.repeat(MAX_CARD_MODEL_CHARS + 20)}\n\u001b[31mred`),
    );

    hear(feed.card('started', AGENT));

    const row = out().trimEnd();

    expect(row.split('\n')).toHaveLength(1);
    expect(row).not.toContain('\u001b');
    expect(row.length).toBeLessThan('◆ Review started · '.length + MAX_CARD_MODEL_CHARS + 5);
  });

  it('leaves the plain log as it was: its text is what saved runs and checks read', () => {
    const { hear, out } = itemRenderer(logLook, names('Sonnet 5.5'));

    hear(feed.card('started', AGENT));

    expect(out()).not.toContain('Sonnet 5.5');
  });
});
