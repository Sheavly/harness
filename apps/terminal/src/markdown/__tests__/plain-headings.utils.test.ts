import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { keepHeadingMarks } from '../plain-headings.utils.js';
import { renderMarkdown } from '../render-markdown.utils.js';

const plain = (markdown: string, width = 40) =>
  renderMarkdown({ markdown, width, plain: true }).join('\n');

describe('headings without styling (NO_COLOR)', () => {
  it.each([
    ['# One', '# One'],
    ['## Two', '## Two'],
    ['### Three', '### Three'],
    ['#### Four', '#### Four'],
    ['##### Five', '##### Five'],
    ['###### Six', '###### Six'],
  ])('keeps the #s of %s, so every level reads as its own', (source, drawn) => {
    expect(plain(source)).toBe(drawn);
  });

  it('tells level 1 from level 2: both were once bold text with no mark', () => {
    expect(plain('# Title')).not.toBe(plain('## Title'));
  });

  it('keeps the blank row under a heading and text that follows it as its own paragraph', () => {
    expect(plain('## What I changed\n- one\n- two')).toBe('## What I changed\n\n- one\n- two');
    expect(plain('# Title\nbody text')).toBe('# Title\n\nbody text');
  });

  it('keeps emphasis and inline code inside a heading readable', () => {
    expect(plain('## The `retry` **fix**')).toBe('## The `retry` fix');
  });

  it('leaves a # that is not a heading alone: no space, a code fence, or text', () => {
    expect(plain('#hashtag and C# code')).toBe('#hashtag and C# code');
    expect(keepHeadingMarks('```sh\n# a comment\n```')).toBe('```sh\n# a comment\n```');
    expect(keepHeadingMarks('~~~\n## not a heading\n~~~\n## a heading')).toBe(
      '~~~\n## not a heading\n~~~\n\\## a heading\n',
    );
  });

  it('closes a fence only with its own marker, so a heading after a longer one is still code', () => {
    expect(keepHeadingMarks('````\n```\n# inside\n````\n# out')).toBe(
      '````\n```\n# inside\n````\n\\# out\n',
    );
  });

  it('does not take a line of inline code that starts with three backticks for a fence', () => {
    expect(plain('```inline``` text\n# Heading after\nbody')).toBe(
      '`inline` text\n# Heading after\n\nbody',
    );
  });

  it('follows CommonMark for fences: a tilde fence may have a backtick in its info, and a closing fence is bare', () => {
    // The tilde fence opens (so the first heading is code), a marker with words after it does not close it.
    expect(keepHeadingMarks('~~~ a`b\n# code\n~~~ not closing\n# still code\n~~~\n# out')).toBe(
      '~~~ a`b\n# code\n~~~ not closing\n# still code\n~~~\n\\# out\n',
    );
  });

  it('keeps the marks of a setext heading of one line', () => {
    expect(plain('Title\n=====\nbody')).toBe('# Title\n\nbody');
    expect(plain('Sub\n---\nbody')).toBe('## Sub\n\nbody');
    expect(plain('intro\n\nTitle\n===')).toBe('intro\n\n# Title');
  });

  it('leaves alone what only looks like a setext heading: a rule, a list, a longer paragraph, code', () => {
    expect(keepHeadingMarks('text\n\n---\nmore')).toBe('text\n\n---\nmore');
    expect(keepHeadingMarks('- item\n---')).toBe('- item\n---');
    expect(keepHeadingMarks('one\ntwo\n---')).toBe('one\ntwo\n---');
    expect(keepHeadingMarks('```\nTitle\n===\n```')).toBe('```\nTitle\n===\n```');
  });

  it('adds no escape code, and wraps a long heading to the width', () => {
    const drawn = plain('## a heading that is longer than the width allows', 20);

    expect(drawn).toBe(stripVTControlCharacters(drawn));
    expect(drawn.split('\n').length).toBeGreaterThan(1);
    expect(drawn.startsWith('## a heading')).toBe(true);
  });

  it('shows the colour screen’s headings as before: bold, with level 1 underlined', () => {
    const [h1] = renderMarkdown({ markdown: '# One', width: 40 });
    const [h2] = renderMarkdown({ markdown: '## Two', width: 40 });

    expect(h1).toContain('\u001b[4m');
    expect(h2).not.toContain('\u001b[4m');
    expect(h2).toContain('\u001b[1m');
  });

  it('draws inline code between backticks, and the words of a heading with it', () => {
    expect(plain('Run `npm test` now')).toBe('Run `npm test` now');
  });
});
