import { describe, expect, it } from 'vitest';
import {
  codeSchema,
  dividerSchema,
  imageSchema,
  kvSchema,
  linkSchema,
  logSchema,
  progressSchema,
  textSchema,
} from '../view-content.validator.js';

const FILE = '11111111-1111-4111-8111-111111111111';

type Schema = { safeParse: (value: unknown) => { success: boolean } };
const accepts = (schema: Schema, value: unknown) => schema.safeParse(value).success;

describe('every component', () => {
  it('may carry an id and an alt, and refuses any other key', () => {
    expect(accepts(dividerSchema, { type: 'divider', id: 'd1', alt: 'a rule' })).toBe(true);
    expect(accepts(dividerSchema, { type: 'divider', extra: 1 })).toBe(false);
    expect(accepts(dividerSchema, { type: 'divider', id: 'Bad Id' })).toBe(false);
    expect(accepts(dividerSchema, { type: 'divider', alt: 'a'.repeat(1000) })).toBe(true);
    expect(accepts(dividerSchema, { type: 'divider', alt: 'a'.repeat(1001) })).toBe(false);
  });
});

describe('text', () => {
  it('takes inline content, a size, a tone and a wrap', () => {
    expect(accepts(textSchema, { type: 'text', content: 'hi' })).toBe(true);
    expect(
      accepts(textSchema, {
        type: 'text',
        content: [{ text: 'hi', strong: true }],
        size: 'large',
        tone: 'muted',
        wrap: 'truncate',
      }),
    ).toBe(true);
  });

  it('refuses a missing content, an unknown enum value and a number', () => {
    expect(accepts(textSchema, { type: 'text' })).toBe(false);
    expect(accepts(textSchema, { type: 'text', content: 'x', size: 'huge' })).toBe(false);
    expect(accepts(textSchema, { type: 'text', content: 'x', wrap: 'clip' })).toBe(false);
    expect(accepts(textSchema, { type: 'text', content: 5 })).toBe(false);
  });
});

describe('code', () => {
  it('takes inline or attached text, a language, a title, a start line and highlights', () => {
    expect(accepts(codeSchema, { type: 'code', text: 'x' })).toBe(true);
    expect(accepts(codeSchema, { type: 'code', text: { attachment: FILE } })).toBe(true);
    expect(
      accepts(codeSchema, {
        type: 'code',
        text: 'x',
        language: 'c++',
        title: 'main',
        startLine: 10,
        highlight: [{ from: 1, to: 3 }],
        wrap: true,
      }),
    ).toBe(true);
  });

  it.each(['TS', 'a b', '', 'a'.repeat(33), 'a/b', '../x'])(
    'refuses the language %j',
    (language) => {
      expect(accepts(codeSchema, { type: 'code', text: 'x', language })).toBe(false);
    },
  );

  it('bounds its text, start line and highlights', () => {
    expect(accepts(codeSchema, { type: 'code', text: 'a'.repeat(48_000) })).toBe(true);
    expect(accepts(codeSchema, { type: 'code', text: 'a'.repeat(48_001) })).toBe(false);
    expect(accepts(codeSchema, { type: 'code', text: 'x', startLine: 0 })).toBe(false);
    expect(accepts(codeSchema, { type: 'code', text: 'x', startLine: 1.5 })).toBe(false);

    const highlights = (count: number) => Array.from({ length: count }, () => ({ from: 1, to: 2 }));

    expect(accepts(codeSchema, { type: 'code', text: 'x', highlight: highlights(32) })).toBe(true);
    expect(accepts(codeSchema, { type: 'code', text: 'x', highlight: highlights(33) })).toBe(false);
    expect(accepts(codeSchema, { type: 'code', text: 'x', highlight: [{ from: 3, to: 2 }] })).toBe(
      false,
    );
    expect(accepts(codeSchema, { type: 'code', text: 'x', highlight: [{ from: 0, to: 2 }] })).toBe(
      false,
    );
  });
});

describe('kv', () => {
  it('takes inline, text, progress and link values', () => {
    expect(
      accepts(kvSchema, {
        type: 'kv',
        items: [
          { label: 'a', value: 'b' },
          { label: [{ text: 'c' }], value: [{ text: 'd' }] },
          { label: 'e', value: { type: 'text', content: 'f' } },
          { label: 'g', value: { type: 'progress', state: 'done' } },
          { label: 'h', value: { type: 'link', to: { url: 'https://a.example' } } },
        ],
      }),
    ).toBe(true);
  });

  it('refuses a container, a button or a refused link as a value', () => {
    for (const value of [
      { type: 'stack', children: [] },
      { type: 'button', id: 'b', label: 'x', action: { name: 'x' } },
      { type: 'link', to: { url: 'javascript:alert(1)' } },
    ]) {
      expect(accepts(kvSchema, { type: 'kv', items: [{ label: 'a', value }] })).toBe(false);
    }
  });

  it('holds at most 64 items', () => {
    const items = (count: number) =>
      Array.from({ length: count }, () => ({ label: 'a', value: 'b' }));

    expect(accepts(kvSchema, { type: 'kv', items: items(64) })).toBe(true);
    expect(accepts(kvSchema, { type: 'kv', items: items(65) })).toBe(false);
  });
});

describe('progress', () => {
  it('takes a fraction, done of total, or no value (indeterminate)', () => {
    expect(accepts(progressSchema, { type: 'progress', state: 'running' })).toBe(true);
    expect(accepts(progressSchema, { type: 'progress', state: 'done', value: 1 })).toBe(true);
    expect(accepts(progressSchema, { type: 'progress', state: 'paused', value: 0 })).toBe(true);
    expect(
      accepts(progressSchema, {
        type: 'progress',
        state: 'failed',
        value: { done: 2, total: 4 },
        label: 'x',
      }),
    ).toBe(true);
  });

  it('refuses a fraction outside 0 to 1, done above total, a negative count and a missing state', () => {
    expect(accepts(progressSchema, { type: 'progress', state: 'running', value: 1.01 })).toBe(
      false,
    );
    expect(accepts(progressSchema, { type: 'progress', state: 'running', value: -0.1 })).toBe(
      false,
    );
    expect(
      accepts(progressSchema, { type: 'progress', state: 'running', value: { done: 5, total: 4 } }),
    ).toBe(false);
    expect(
      accepts(progressSchema, {
        type: 'progress',
        state: 'running',
        value: { done: -1, total: 4 },
      }),
    ).toBe(false);
    expect(
      accepts(progressSchema, {
        type: 'progress',
        state: 'running',
        value: { done: 1.5, total: 4 },
      }),
    ).toBe(false);
    expect(accepts(progressSchema, { type: 'progress', value: 0.5 })).toBe(false);
    expect(accepts(progressSchema, { type: 'progress', state: 'stuck' })).toBe(false);
  });
});

describe('link', () => {
  it('takes every allowed target and a label of at most 200 characters', () => {
    for (const to of [
      { url: 'https://a.example' },
      { attachment: FILE },
      { node: 'a1' },
      { view: 'v' },
    ]) {
      expect(accepts(linkSchema, { type: 'link', to })).toBe(true);
    }

    expect(accepts(linkSchema, { type: 'link', to: { node: 'a1' }, label: 'a'.repeat(200) })).toBe(
      true,
    );
    expect(accepts(linkSchema, { type: 'link', to: { node: 'a1' }, label: 'a'.repeat(201) })).toBe(
      false,
    );
  });

  it('refuses a javascript: and a file: URL, and a missing target', () => {
    expect(accepts(linkSchema, { type: 'link', to: { url: 'javascript:alert(1)' } })).toBe(false);
    expect(accepts(linkSchema, { type: 'link', to: { url: 'file:///etc/passwd' } })).toBe(false);
    expect(accepts(linkSchema, { type: 'link' })).toBe(false);
  });
});

describe('image', () => {
  it('needs an attachment and an alt of 1 to 500 characters', () => {
    expect(accepts(imageSchema, { type: 'image', attachment: FILE, alt: 'chart' })).toBe(true);
    expect(
      accepts(imageSchema, { type: 'image', attachment: FILE, alt: 'a'.repeat(500), size: 'full' }),
    ).toBe(true);
    expect(accepts(imageSchema, { type: 'image', attachment: FILE, alt: '' })).toBe(false);
    expect(accepts(imageSchema, { type: 'image', attachment: FILE, alt: 'a'.repeat(501) })).toBe(
      false,
    );
    expect(accepts(imageSchema, { type: 'image', attachment: FILE })).toBe(false);
    expect(accepts(imageSchema, { type: 'image', alt: 'x' })).toBe(false);
  });

  it('takes an attachment only: no url, so nothing is fetched from a remote host', () => {
    expect(accepts(imageSchema, { type: 'image', url: 'https://a.example/x.png', alt: 'x' })).toBe(
      false,
    );
    expect(
      accepts(imageSchema, { type: 'image', attachment: 'https://a.example/x.png', alt: 'x' }),
    ).toBe(false);
  });
});

describe('log', () => {
  const line = { text: [{ text: 'ok', tone: 'success' }], at: 5 };

  it('takes run lines, or a bound source, and the follow, tail and ansi hints', () => {
    expect(accepts(logSchema, { type: 'log', lines: [line] })).toBe(true);
    expect(accepts(logSchema, { type: 'log', lines: [] })).toBe(true);
    expect(
      accepts(logSchema, {
        type: 'log',
        title: 'Output',
        source: { kind: 'node-output', node: 'c1' },
        ansi: 'sgr',
        follow: true,
        tail: 10_000,
      }),
    ).toBe(true);
  });

  it('takes run lines only: a string line, which could carry escapes, is refused', () => {
    expect(accepts(logSchema, { type: 'log', lines: [{ text: '\u001b[31mred' }] })).toBe(false);
    expect(accepts(logSchema, { type: 'log', lines: ['plain'] })).toBe(false);
    expect(
      accepts(logSchema, {
        type: 'log',
        lines: [{ text: [{ text: 'x', href: { url: 'javascript:alert(1)' } }] }],
      }),
    ).toBe(false);
  });

  it('has exactly one of lines and source', () => {
    expect(accepts(logSchema, { type: 'log' })).toBe(false);
    expect(
      accepts(logSchema, {
        type: 'log',
        lines: [line],
        source: { kind: 'node-output', node: 'c1' },
      }),
    ).toBe(false);
  });

  it('refuses the reserved frames source and an ansi mode on inline lines', () => {
    expect(accepts(logSchema, { type: 'log', source: { kind: 'frames', stream: 's' } })).toBe(
      false,
    );
    expect(accepts(logSchema, { type: 'log', lines: [line], ansi: 'sgr' })).toBe(false);
  });

  it('bounds the lines (500), the runs of a line (32) and the tail (1 to 10,000)', () => {
    const lines = (count: number) => Array.from({ length: count }, () => line);
    const runs = (count: number) => ({
      text: Array.from({ length: count }, () => ({ text: 'x' })),
    });

    expect(accepts(logSchema, { type: 'log', lines: lines(500) })).toBe(true);
    expect(accepts(logSchema, { type: 'log', lines: lines(501) })).toBe(false);
    expect(accepts(logSchema, { type: 'log', lines: [runs(32)] })).toBe(true);
    expect(accepts(logSchema, { type: 'log', lines: [runs(33)] })).toBe(false);

    const source = { kind: 'node-output', node: 'c1' };

    expect(accepts(logSchema, { type: 'log', source, tail: 0 })).toBe(false);
    expect(accepts(logSchema, { type: 'log', source, tail: 10_001 })).toBe(false);
  });

  it('refuses a negative or fractional timestamp', () => {
    expect(accepts(logSchema, { type: 'log', lines: [{ text: [], at: -1 }] })).toBe(false);
    expect(accepts(logSchema, { type: 'log', lines: [{ text: [], at: 1.5 }] })).toBe(false);
  });
});
