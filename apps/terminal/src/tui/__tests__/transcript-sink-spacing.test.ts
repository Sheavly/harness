import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { feedItems } from '../../chat/testing/feed-items.fake.js';
import type { ShellMark } from '../../marks/marks.types.js';
import { createChatLook } from '../../render/chat-look.utils.js';
import { Renderer } from '../../render/render.service.js';
import { itemFeed } from '../../testing/item-feed.fake.js';
import { createPalette } from '../../theme/palette.utils.js';
import { THEMES } from '../../theme/theme.constants.js';
import type { ChatItem } from '../../transcript/transcript.types.js';
import { TranscriptSink } from '../transcript-sink.service.js';
import { harnessColumns } from '../view.utils.js';

const palette = createPalette(THEMES.default);
const COLUMNS = 60;

/**
 * The chat's own pipeline (the `Renderer` in the chat look and the sink) with the two things the
 * session does when a prompt's run ends: the line break it writes, and the end of the turn.
 */
function chat(params: { plain?: boolean } = {}) {
  const printed: { line: string; mark: ShellMark | undefined }[] = [];
  const sink = new TranscriptSink({
    columns: COLUMNS,
    palette,
    ...(params.plain && { plain: true }),
    print: (line, mark) => void printed.push({ line, mark }),
    setLive: () => undefined,
    requestRender: () => undefined,
  });
  const renderer = new Renderer(
    sink.write,
    createChatLook({ palette, columns: () => harnessColumns(COLUMNS) }),
    sink.reply,
  );
  const feed = feedItems();

  return {
    feed,
    sink,
    hear: (...items: ChatItem[]) => {
      for (const item of items) renderer.item(item);
    },
    /** What `ChatSession` does at the end of a prompt's run, after the `done` event. */
    endRun: () => {
      sink.write('\n');
      sink.endTurn('completed');
    },
    rows: () => printed.map(({ line }) => stripVTControlCharacters(line)),
    marks: () => printed.map(({ mark }) => mark),
  };
}

const step = (n: number) => itemFeed.toolDone({ n, callId: `c${n}`, description: `Step ${n}` });
const stepRows = (n: number) => [`  ⏺ Step ${n}  $ c${n}`, '    ⎿ ✓ 2 chars · 0.3s', '      ok'];

/** The rows from the first one that shows something to the last, without the blank rows around. */
const body = (rows: string[]) => rows.slice(rows.findIndex((row) => row !== ''));

describe('one blank row between a reply and what follows it, never two', () => {
  it('separates a reply from a harness row that comes in a later run', () => {
    const { feed, hear, endRun, rows } = chat();

    hear(feed.text("The sleep sub-agent is still running, so I'm waiting."), feed.done());
    endRun();
    hear(
      feed.event({
        seq: 0,
        type: 'task_completed',
        task: {
          id: 't1',
          callId: 'c3',
          command: 'x',
          description: 'x',
          kind: 'command',
          startedAt: 1000,
          endedAt: 2000,
          status: 'completed',
          exitCode: 0,
          output: 'done',
        },
      } as never),
    );

    expect(body(rows())).toEqual([
      "▎ The sleep sub-agent is still running, so I'm waiting.",
      '',
      '  ✓ t1 completed · exit 0 · 1.0s · $ x',
      '    ⎿ done',
    ]);
  });

  it('puts the blank after the last reply of a run in the transcript, where the status line sits under it', () => {
    const { feed, hear, endRun, rows, marks } = chat();

    hear(feed.text('Final words.'), feed.done());
    endRun();

    expect(rows().slice(-2)).toEqual(['▎ Final words.', '']);
    // The end of the turn is on that blank row, not on the reply's last row.
    expect(marks().slice(-2)).toEqual([undefined, 'done']);
  });

  it.each([
    ['no newline', 'Final words.'],
    ['a trailing newline', 'Final words.\n'],
    ['a trailing blank line', 'Final words.\n\n'],
    ['a code block', 'Final words.\n\n```ts\nconst x = 1;\n```'],
    ['a code block and a blank line', 'Final words.\n\n```ts\nconst x = 1;\n```\n'],
  ])('ends a run whose reply ends with %s with exactly one blank row', (_name, reply) => {
    const { feed, hear, endRun, rows } = chat();

    hear(feed.text(reply), feed.done());
    endRun();

    const all = rows();
    const last = all.findLastIndex((row) => row !== '');

    expect(all.slice(last + 1)).toEqual(['']);
  });

  it('adds no blank of its own at the end of a run that ended with a step', () => {
    const { hear, feed, endRun, rows } = chat();

    hear(step(1), feed.done());
    endRun();

    // The one blank is the line break the session writes, as it always was.
    expect(rows().slice(-4)).toEqual([...stepRows(1), '']);
  });

  it('keeps one blank on each side of a step that interrupts a reply, and when it resumes', () => {
    const { feed, hear, endRun, rows } = chat();

    hear(
      feed.text('Before.'),
      step(1),
      feed.text('After.'),
      step(2),
      feed.text('Last.'),
      feed.done(),
    );
    endRun();

    expect(body(rows())).toEqual([
      '▎ Before.',
      '',
      ...stepRows(1),
      '',
      '▎ After.',
      '',
      ...stepRows(2),
      '',
      '▎ Last.',
      '',
    ]);
  });

  it('does the same for a reply cut in the middle of a sentence', () => {
    const { feed, hear, endRun, rows } = chat();

    hear(feed.text('half a sen'), step(1), feed.text('tence.'), feed.done());
    endRun();

    expect(body(rows())).toEqual(['▎ half a sen', '', ...stepRows(1), '', '▎ tence.', '']);
  });

  it('does not double the blank when the model’s text ends with one before a step', () => {
    const { feed, hear, rows } = chat();

    hear(feed.text('Before.\n\n'), step(1));

    expect(body(rows())).toEqual(['▎ Before.', '', ...stepRows(1)]);
  });

  it('separates a reply from a notice of the screen’s own, and a notice from a reply', () => {
    const { feed, hear, sink, rows } = chat();

    hear(feed.text('One.'), feed.done());
    sink.endTurn('completed');
    sink.notice('lost the feed');
    hear(feed.text('Two.'));
    sink.flush();

    expect(body(rows())).toEqual(['▎ One.', '', '  lost the feed', '', '▎ Two.']);
  });

  it('leaves the user’s own message as it was: one blank before it, and its own rows after', () => {
    const { feed, hear, endRun, sink, rows, marks } = chat();

    hear(feed.text('Final words.'), feed.done());
    endRun();
    sink.echo('next');

    expect(rows().slice(-4)).toEqual(['▎ Final words.', '', '› next', '']);
    expect(marks().slice(-4)).toEqual([undefined, 'done', 'prompt', 'output']);
  });

  it('still closes a turn that ended with a step on the blank row of the next message', () => {
    const { feed, hear, endRun, sink, rows, marks } = chat();

    hear(step(1), feed.done());
    endRun();
    sink.echo('next');

    expect(rows().slice(-3)).toEqual(['', '› next', '']);
    expect(marks().slice(-3)).toEqual(['done', 'prompt', 'output']);
  });

  it('draws the same rows a character at a time as all at once', () => {
    const reply = '# Release notes\n\nFirst paragraph.\n\n- a\n- b\n\n```ts\nx\n```\n\nEnd.';
    const whole = chat();
    const pieces = chat();

    whole.hear(whole.feed.text(reply), step(1), whole.feed.text(reply), whole.feed.done());
    whole.endRun();

    for (const piece of [reply, '', reply]) {
      if (piece === '') pieces.hear(step(1));
      else for (const character of piece) pieces.hear(pieces.feed.text(character));
    }

    pieces.hear(pieces.feed.done());
    pieces.endRun();

    expect(pieces.rows()).toEqual(whole.rows());
    expect(pieces.marks()).toEqual(whole.marks());
  });
});

describe('the marker before a reply that opens with a heading', () => {
  it.each([
    [
      'an ATX heading',
      '# Release notes\n\nFirst paragraph.',
      ['▎ Release notes', 'First paragraph.'],
    ],
    ['a setext heading', 'Release notes\n=============\n\nFirst.', ['▎ Release notes', 'First.']],
    ['a paragraph', 'Release notes.\n\nFirst.', ['▎ Release notes.', 'First.']],
  ])(
    'marks the first row of a reply that opens with %s, and no other block',
    (_name, reply, shown) => {
      const { feed, hear, endRun, rows } = chat();

      hear(feed.text(reply), feed.done());
      endRun();

      const marked = body(rows()).filter((row) => row !== '' && !row.startsWith('====='));

      expect(marked).toEqual(shown);
    },
  );

  it('writes the heading’s #s after the marker when there is no styling, so a copy is clean', () => {
    const { feed, hear, endRun, rows } = chat({ plain: true });

    hear(feed.text('# Release notes\n\n## Details\n\nFirst.'), feed.done());
    endRun();

    expect(body(rows())).toEqual(['▎ # Release notes', '', '## Details', '', 'First.', '']);
  });

  it.each([
    ['a table', '| a | b |\n|---|---|\n| 1 | 2 |'],
    ['a list', '- one\n- two'],
    ['a quote', '> quoted'],
    ['a code fence', '```ts\nx\n```'],
    ['a rule', '---'],
  ])('leaves %s that opens the reply unmarked and marks the heading after it', (_name, block) => {
    const { feed, hear, endRun, rows } = chat();

    hear(feed.text(`${block}\n\n# Then a heading\n\nprose`), feed.done());
    endRun();

    const marked = rows().filter((row) => row.startsWith('▎'));

    expect(marked).toEqual(['▎ Then a heading']);
  });

  it('marks a heading that continues the reply after a step, and not one in the middle', () => {
    const { feed, hear, endRun, rows } = chat();

    hear(feed.text('Intro.\n\n# Middle\n\ntext'), step(1), feed.text('# After the step\n\nmore'));
    hear(feed.done());
    endRun();

    expect(rows().filter((row) => row.startsWith('▎'))).toEqual(['▎ Intro.', '▎ After the step']);
  });
});
