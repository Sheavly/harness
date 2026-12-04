import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { MAX_ITEM_DESCRIPTION_CHARS } from '@sheavly/protocol/item/item.constants';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { describe, expect, it } from 'vitest';
import type { EntryEvent } from '@sheavly/protocol/event/event.types';
import type { SubAgentCard } from '../../transcript/transcript.types.js';
import { itemFeed } from '../../testing/item-feed.fake.js';
import { itemRenderer } from '../../testing/item-renderer.fake.js';
import { batchOf } from '../../testing/steps.fake.js';
import { createChatLook } from '../chat-look.utils.js';
import { logLook } from '../log-look.utils.js';
import { COMMAND_LINE_MAX } from '../render.constants.js';

const SPLIT = 'first\nsecond\r\nthird\u2028fourth';
const FLAT = 'first second third fourth';
const lines = (text: string) => text.split('\n').filter((line) => line !== '');

/** A `run_command` call whose command is `command`. */
const callOf = (command: string) => ({
  id: callIdSchema.parse('c1'),
  name: 'run_command',
  input: { command },
});

/** The start of a step, the batch that names it, and its result. */
function stepOf(params: {
  command: string;
  description?: string;
  content?: string;
  isError?: boolean;
}) {
  const call = callOf(params.command);
  const description = params.description ?? 'Build';
  const started: EntryEvent = { seq: 0, type: 'tool_call_started', call, description };
  const result: EntryEvent = {
    seq: 2,
    type: 'tool_result',
    call,
    description,
    message: {
      role: 'tool',
      toolCallId: call.id,
      content: params.content ?? 'ok',
      isError: params.isError ?? false,
    },
    durationMs: 300,
  };

  return { started, batch: batchOf(started), result };
}

const card = (title: string): SubAgentCard => ({
  id: nodeIdSchema.parse('worker'),
  title,
  depth: 1,
  parent: nodeIdSchema.parse('main'),
  root: nodeIdSchema.parse('main'),
  state: 'running',
});

describe.each([
  ['chat', createChatLook],
  ['log', () => logLook],
])('model-controlled single-line fields, in the %s look', (_name, look) => {
  const setup = () => itemRenderer(look());

  it('draws a command with line breaks on one line, a heredoc still recognisable', () => {
    const { renderer, out } = setup();
    const { started, batch } = stepOf({ command: SPLIT });

    for (const event of [started, batch]) renderer.event(event);

    expect(out()).toContain(`⏺ Build  $ ${FLAT}\n`);
    expect(lines(out())).toHaveLength(1);

    const heredoc = setup();
    const doc = stepOf({ command: 'cat <<EOF > a.txt\nhello\nEOF' });

    for (const event of [doc.started, doc.batch]) heredoc.renderer.event(event);

    expect(heredoc.out()).toContain('$ cat <<EOF > a.txt hello EOF\n');
  });

  it('draws a normal command byte for byte, and cuts a long one at the command cap', () => {
    const { renderer, out } = setup();
    const normal = stepOf({ command: 'npm test -- --run "a b" && echo $HOME' });
    const long = stepOf({ command: 'x'.repeat(COMMAND_LINE_MAX + 50) });

    for (const event of [normal.started, normal.batch, long.started, long.batch]) {
      renderer.event(event);
    }

    expect(out()).toContain('$ npm test -- --run "a b" && echo $HOME\n');
    expect(out()).toContain(`$ ${'x'.repeat(COMMAND_LINE_MAX)}…\n`);
  });

  it('keeps a failed step’s head on one line, with its command', () => {
    const { renderer } = setup();
    const { started, batch, result } = stepOf({
      command: `${SPLIT}\u001b[2J`,
      content: 'boom\nsecond line',
      isError: true,
    });

    for (const event of [started, batch, result]) renderer.event(event);

    expect(renderer.failures.failures.map(({ title }) => title)).toEqual([
      `Build  $ ${FLAT}\\u001b[2J`,
    ]);
  });

  it('draws a sub-agent’s title on one line', () => {
    const { hear, out } = setup();

    hear({ type: 'agent', change: 'started', agent: card(SPLIT) });

    expect(out()).toContain(FLAT);
    expect(lines(out())).toHaveLength(1);
  });

  it('draws a tool name in the too-large notice on one line', () => {
    const { hear, out } = setup();

    hear({
      type: 'event_omitted',
      eventType: 'tool_result',
      seq: 4,
      size: 90_000,
      call: { id: callIdSchema.parse('c1'), name: SPLIT },
    });

    expect(out()).toContain(`the result of ${FLAT} was too large`);
    expect(lines(out())).toHaveLength(1);
  });
});

describe('a title full of control characters', () => {
  const ESCAPED = `${'\\u001b'.repeat(250)}tail`;
  const hostile = `${'\u001b'.repeat(250)}tail`;

  it('is escaped once: a started and a completed item show the same title', () => {
    const { hear, renderer, out } = itemRenderer(createChatLook());

    hear(itemFeed.toolStarted({ n: 1, callId: 'c1', description: hostile }));
    const started = renderer.running[0]?.description;

    hear(itemFeed.toolDone({ n: 1, callId: 'c1', description: hostile }));

    expect(started).toBe(ESCAPED);
    expect(out()).toContain(`⏺ ${ESCAPED}  $ c1\n`);
    expect(out()).not.toContain('\\\\u001b');
  });

  it('does not end in half an emoji where the cap falls inside one', () => {
    const { renderer, out } = itemRenderer(createChatLook());
    // An item's description is capped by its schema; only an event can carry a longer one.
    const { started, batch } = stepOf({
      command: 'ls',
      description: `${'a'.repeat(MAX_ITEM_DESCRIPTION_CHARS - 1)}😀tail`,
    });

    for (const event of [started, batch]) renderer.event(event);

    expect(out()).toContain(`⏺ ${'a'.repeat(MAX_ITEM_DESCRIPTION_CHARS - 1)}…  $ ls\n`);
    expect(/\p{Surrogate}/u.test(out())).toBe(false);
  });
});
