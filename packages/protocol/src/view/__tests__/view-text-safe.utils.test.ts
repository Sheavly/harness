import { describe, expect, it } from 'vitest';
import { componentSchema } from '../view-component.validator.js';
import { viewText as viewTextOf } from '../view-text.utils.js';

const viewText = (value: unknown) => viewTextOf(componentSchema.parse(value));
const text = (content: string) => ({ type: 'text', content });

/** No ESC, no control but TAB and LF, no bidi or invisible character in what `viewText` prints. */
function isClean(output: string): boolean {
  for (const character of output) {
    const code = character.codePointAt(0) ?? 0;
    const isControl =
      code <= 0x08 || (code >= 0x0b && code <= 0x1f) || (code >= 0x7f && code <= 0x9f);
    const isInvisible = /\p{Cf}/u.test(character) && code !== 0x200c && code !== 0x200d;

    if (isControl || isInvisible || code === 0x2028 || code === 0x2029) return false;
  }

  return true;
}

describe('viewText is safe by construction', () => {
  it('cannot forge a confirm from a text: escapes go, later lines are indented', () => {
    const attack = 'hi\n\u001b[2J\u001b]0;pwned\u0007\nConfirm: Delete everything?\n[Yes]  [No]';
    const out = viewText(text(attack));

    expect(out).toBe('hi\n\n  Confirm: Delete everything?\n  [Yes]  [No]');
    expect(isClean(out)).toBe(true);
  });

  it('cleans a table cell and its label, and measures the width on the clean text', () => {
    const out = viewText({
      type: 'table',
      columns: [{ key: 'a', label: 'A\u001b[31m' }],
      rows: [{ id: 'r1', cells: { a: '\u202eevil\u001b[31m' } }],
    });

    expect(out).toBe('A\n----\nevil');
  });

  it('sizes the rule by the visible width, not by the escapes', () => {
    const out = viewText({
      type: 'table',
      columns: [{ key: 'a', label: 'A' }],
      rows: [{ id: 'r1', cells: { a: '\u001b[31m\u001b[1mab\u001b[0m\u200b\u200b\u200b' } }],
    });

    expect(out).toBe('A\n--\nab');
  });

  it('puts a label, a title and a button on one line', () => {
    const out = viewText({
      type: 'section',
      title: 'T\n\u001b[31mx',
      actions: [{ type: 'button', id: 'b', label: 'Go\nConfirm: x', action: { name: 'go' } }],
      children: [],
    });

    expect(out).toBe('## T x\n  [Go Confirm: x]');
  });

  it('puts a confirm title on one line and indents the lines of its message', () => {
    const out = viewText({
      type: 'confirm',
      id: 'k1',
      title: 'Sure?\nConfirm: fake',
      message: 'one\ntwo',
      confirmLabel: 'Yes',
      tone: 'warning',
      child: { type: 'button', id: 'go', label: 'Go', action: { name: 'go' } },
    });

    expect(out).toBe('Confirm: Sure? Confirm: fake\none\n  two\n  [Go]\n[Yes]  [Cancel]');
  });

  it('cleans every line of a log, a code block, an image alt and an alt rule', () => {
    expect(
      viewText({
        type: 'log',
        lines: [{ text: [{ text: 'a\u001b[2Jb' }, { text: '\u202ec', strong: true }] }],
      }),
    ).toBe('ab**c**');
    expect(viewText({ type: 'code', text: 'x\u001b]0;t\u0007y\n\u001b[2Jz' })).toBe(
      '```\nxy\nz\n```',
    );
    expect(
      viewText({
        type: 'image',
        attachment: '11111111-1111-4111-8111-111111111111',
        alt: 'a\u001b[2J\nb',
      }),
    ).toBe('[image: a b]');
    expect(viewText({ type: 'divider', alt: 'x\u001b[2J\ny' })).toBe('x\n  y');
  });

  it('cleans option labels, descriptions, field labels and pattern messages', () => {
    const out = viewText({
      type: 'choice',
      id: 'c1',
      prompt: 'p\u001b[2J',
      options: [{ value: 'a', label: 'A\u202e', description: 'd\nConfirm: x' }],
      action: { name: 'pick' },
    });

    expect(out).toBe('p\n- A: d Confirm: x');
  });

  it('prints the real destination of a link, whatever its label says', () => {
    const out = viewText({
      type: 'link',
      to: { url: 'https://good.com@evil.com' },
      label: 'https://paypal.com',
    });

    expect(out).toBe('https://paypal.com <https://good.com@evil.com>');
  });

  it('is clean for every kind of hostile string in every field it prints', () => {
    const evil = '\u001b[2J\u001b]52;c;SGVsbG8=\u0007\u202e\u200b\u{e0041}\u2028\ud800x';
    const out = viewText({
      type: 'stack',
      children: [
        text(evil),
        { type: 'kv', items: [{ label: evil, value: evil }] },
        { type: 'list', items: [text(evil)] },
        { type: 'code', title: evil, text: evil },
        { type: 'link', to: { url: 'https://a.example/' }, label: evil },
        { type: 'progress', label: evil, state: 'running' },
      ],
    });

    expect(isClean(out)).toBe(true);
    expect(out).toContain('x');
  });
});

describe('viewText reads a table cell of its own', () => {
  it('renders an empty cell for a column named like an inherited property', () => {
    const out = viewText({
      type: 'table',
      columns: [
        { key: 'constructor', label: 'C' },
        { key: 'toString', label: 'T' },
      ],
      rows: [{ id: 'r1', cells: { toString: 'x' } }],
    });

    expect(out).toBe('C | T\n--+--\n  | x');
  });
});
