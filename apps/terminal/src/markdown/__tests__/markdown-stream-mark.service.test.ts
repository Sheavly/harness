import { describe, expect, it } from 'vitest';
import { MarkdownStream } from '../markdown-stream.service.js';

/** Wraps a block at ten columns, so a test sees which line of a block gets the marker. */
const wrap = (markdown: string): string[] =>
  markdown.split('\n').flatMap((line) => line.match(/.{1,10}/g) ?? ['']);

const drawFence = (info: string) => ({
  open: () => [`⌈${info}`],
  line: (code: string) => [`  ${code}`],
  close: () => [],
});

const stream = (mark?: string) =>
  new MarkdownStream({ render: wrap, drawFence, ...(mark && { mark }) });

describe('MarkdownStream: the marker of the agent’s words', () => {
  it('starts the first line of the first block, and no other line of it', () => {
    const markdown = stream('▎');

    expect(markdown.push('aaaaaaaaaabbbbbbbbbb\n\n')).toBe('▎ aaaaaaaaaa\nbbbbbbbbbb\n\n');
  });

  it('marks a reply once: its later blocks are not marked', () => {
    const markdown = stream('▎');

    expect(markdown.push('one\n\ntwo\n\n')).toBe('▎ one\n\ntwo\n\n');
  });

  it('marks nothing when it has no marker', () => {
    expect(stream().push('one\n\ntwo\n\n')).toBe('one\n\ntwo\n\n');
  });

  it('marks the continuation of a reply after something interrupted it', () => {
    const markdown = stream('▎');

    expect(markdown.push('one\n\n')).toBe('▎ one\n\n');
    expect(markdown.pause()).toBe('');
    expect(markdown.push('two\n\nthree\n\n')).toBe('▎ two\n\nthree\n\n');
  });

  it('marks the text that was left open when the interruption came, and then the next text again', () => {
    const markdown = stream('▎');

    markdown.push('half a paragraph');
    expect(markdown.pause()).toBe('▎ half a par\nagraph');
    expect(markdown.push('next\n\n')).toBe('▎ next\n\n');
  });

  it('marks a new reply after the old one ended', () => {
    const markdown = stream('▎');

    expect(markdown.push('one\n\n')).toBe('▎ one\n\n');
    expect(markdown.flush()).toBe('');
    expect(markdown.push('two\n\n')).toBe('▎ two\n\n');
  });

  it('never marks the rule or a line of a code fence, and marks the prose after it', () => {
    const markdown = stream('▎');

    expect(markdown.push('```ts\nconst a = 1;\n```\n\nafter\n\n')).toBe(
      '⌈ts\n  const a = 1;\n\n▎ after\n\n',
    );
  });

  it('does not mark the lines of a fence an interruption reopens, whatever the prose is that follows', () => {
    const markdown = stream('▎');

    markdown.push('```ts\nconst a = 1;\n');
    markdown.pause();
    expect(markdown.push('const b = 2;\n```\n')).toBe('⌈ts\n  const b = 2;\n');
  });

  it.each([
    ['a table', '| a | b |\n|---|---|\n| 1 | 2 |'],
    ['a table without outer pipes', 'a | b\n--|--\n1 | 2'],
    ['a list', '- one\n- two'],
    ['a numbered list', '1. one\n2. two'],
    ['a quote', '> quoted'],
    ['a rule', '---'],
    ['a rule of stars', '* * *'],
    ['indented code', '    code'],
  ])('puts no marker on %s, and puts it on the first paragraph after it', (_name, block) => {
    const markdown = stream('▎');
    const first = markdown.push(`${block}\n\n`);

    expect(first).not.toContain('▎');
    expect(markdown.push('prose\n\n')).toBe('▎ prose\n\n');
    expect(markdown.push('more\n\n')).toBe('more\n\n');
  });

  it.each([
    ['an ATX heading', '# Notes', '▎ # Notes\n\n'],
    ['a level three heading', '### Notes', '▎ ### Notes\n\n'],
    ['a setext heading', 'Notes\n=====', '▎ Notes\n=====\n\n'],
    ['a level two setext heading', 'Notes\n-----', '▎ Notes\n-----\n\n'],
    [
      'a heading with a paragraph under it in the same block',
      '# Notes\ntext',
      '▎ # Notes\ntext\n\n',
    ],
  ])(
    'puts the marker on %s that opens the reply, and not again on the prose after it',
    (_n, block, drawn) => {
      const markdown = stream('▎');

      expect(markdown.push(`${block}\n\n`)).toBe(drawn);
      expect(markdown.push('prose\n\n')).toBe('prose\n\n');
    },
  );

  it('lets a heading that wraps continue at column 0, like prose', () => {
    expect(stream('▎').push('# Release notes today\n\n')).toBe('▎ # Release \nnotes toda\ny\n\n');
  });

  it('puts no marker on a heading in the middle of a reply', () => {
    expect(stream('▎').push('prose\n\n# Middle\n\nmore\n\n')).toBe(
      '▎ prose\n\n# Middle\n\nmore\n\n',
    );
  });

  it('marks a heading that continues the reply after something interrupted it, once', () => {
    const markdown = stream('▎');

    expect(markdown.push('one\n\n')).toBe('▎ one\n\n');
    markdown.pause();
    expect(markdown.push('# Next\n\nthen prose\n\n')).toBe('▎ # Next\n\nthen prose\n\n');
  });

  it('keeps the marker for the prose after a table, list, quote, fence or rule that opens the reply', () => {
    for (const opening of [
      '| a | b |\n|---|---|\n| 1 | 2 |',
      '- one',
      '> q',
      '```\ncode\n```',
      '---',
    ]) {
      const markdown = stream('▎');

      expect(markdown.push(`${opening}\n\n`)).not.toContain('▎');
      expect(markdown.push('# Then\n\nprose\n\n')).toBe('▎ # Then\n\nprose\n\n');
    }
  });

  it('puts no marker on a code block, and marks the prose after it', () => {
    const markdown = stream('▎');

    expect(markdown.push('```\ncode\n```\n\nprose\n\n')).toBe('⌈\n  code\n\n▎ prose\n\n');
  });

  it('marks the first row of a paragraph, also when a list follows it in the block', () => {
    expect(stream('▎').push('intro\n- one\n\n')).toBe('▎ intro\n- one\n\n');
  });

  it('marks nothing in a reply made only of a list', () => {
    const markdown = stream('▎');

    expect(markdown.push('- one\n- two')).toBe('');
    expect(markdown.flush()).toBe('- one\n- two');
  });

  it('draws the same rows a character at a time as all at once, whatever the reply opens with', () => {
    const replies = [
      '| a | b |\n|---|---|\n| 1 | 2 |\n\nprose\n',
      '- one\n\nprose\n',
      'plain\n',
      '# Title\n\nprose\n',
      'Title\n=====\n\nprose\n',
      'prose\n\n# Middle\n\nmore\n',
    ];

    for (const reply of replies) {
      const whole = stream('▎');
      const pieces = stream('▎');
      let written = '';

      for (let index = 0; index < reply.length; index++) {
        written += pieces.push(reply.charAt(index));
      }

      written += pieces.flush();

      expect(written).toBe(whole.push(reply) + whole.flush());
    }
  });

  it('marks the first line that shows something, not a blank one that comes before it', () => {
    const markdown = new MarkdownStream({
      render: (text) => ['', text],
      drawFence,
      mark: '▎',
    });

    expect(markdown.push('x\n\n')).toBe('\n▎ x\n\n');
  });
});
