/**
 * A long or dense ordinary reply is not refused for what it would be as structure when it fits as
 * lines of text, a few texts or plain words (`MARKDOWN_FITS`): only a source that fits as none is.
 * The inputs are the ones a browser demo found refused: 300 bullets with bold, a link and code
 * (17 KB), 120 groups of four nested bullets, and a quote of 400 rich bullets.
 */
import { describe, expect, it } from 'vitest';
import { validateView as validateWire } from '@sheavly/protocol/view/view-validate.utils';
import { MAX_MARKDOWN_CHARS } from '../../authoring/authoring.constants.js';
import { ui } from '../../builders/builders.utils.js';
import { describeTiming, isTooSlow, measureSource } from '../../testing/markdown-timing.fake.js';
import {
  nestedBullets,
  quotedBullets,
  REPLY,
  richBullets,
} from '../../testing/markdown-replies.fake.js';
import { seeded } from '../../testing/seeded-random.fake.js';
import { normaliseView } from '../normalise.utils.js';

const typesIn = (value: unknown) =>
  [...JSON.stringify(value).matchAll(/"type":"([a-z-]+)"/g)].map(([, type]) => type);

/** Where a reply may stand: at the root, in a stack, in a section in a stack. */
const PLACES: [string, (markdown: ReturnType<typeof ui.markdown>) => unknown][] = [
  ['the root', (markdown) => markdown],
  ['a stack', (markdown) => ui.stack(markdown)],
  ['a section in a stack', (markdown) => ui.stack(ui.section({ title: 'T' }, markdown))],
];

describe('a long or dense reply is accepted, not refused for its structure', () => {
  const INPUTS: [string, string, string][] = [
    ['300 bullets with bold, a link and code', richBullets(300), 'https://example.com/d/299'],
    ['120 groups of four nested bullets', nestedBullets(120), 'fourth of 119'],
    ['a quote of 400 rich bullets', quotedBullets(400), 'https://e.com/399'],
  ];

  it.each(INPUTS)(
    'accepts %s, wherever it stands, with every item in it',
    (_name, source, last) => {
      for (const [place, put] of PLACES) {
        const result = normaliseView(put(ui.markdown(source)));

        expect(result.ok, place).toBe(true);

        if (!result.ok) continue;

        expect(validateWire(result.view), place).toEqual([]);
        expect(JSON.stringify(result.view), place).toContain(last);
      }
    },
  );

  it('keeps the structure when it fits, and gives it up only when it does not', () => {
    const small = normaliseView(ui.stack(ui.markdown(richBullets(100))));
    const large = normaliseView(ui.stack(ui.markdown(richBullets(300))));

    if (!small.ok || !large.ok) throw new Error('refused');

    // 100 bullets are a `list` of items; 300 are more than a list holds (200), so lines of text.
    expect(typesIn(small.view)).toContain('list');
    expect(typesIn(large.view)).not.toContain('list');
    expect(typesIn(large.view)).toContain('text');
  });

  it('keeps a link a link while the fit allows it, and its URL as visible text when not', () => {
    const links = (count: number) => {
      const result = normaliseView(ui.stack(ui.markdown(richBullets(count))));

      if (!result.ok) throw new Error('refused');

      const text = JSON.stringify(result.view);

      return {
        runs: text.match(/"href":\{"url":"https:\/\/example\.com\/d\/\d+"\}/g)?.length,
        text,
      };
    };

    // 100 bullets keep each link as a link run; 300 are written as plain words, where the link's
    // text is followed by its URL, so where it went is still there.
    expect(links(100).runs).toBe(100);
    expect(links(300).runs).toBeUndefined();
    expect(links(300).text).toContain('docs (https://example.com/d/299)');
  });

  it('accepts the largest reply of each kind the authoring cap allows', () => {
    const largest = (make: (count: number) => string) => {
      let count = 1;

      while (make(count + 1).length <= MAX_MARKDOWN_CHARS) count += 1;

      return make(count);
    };
    const replies: [string, (count: number) => string][] = [
      ['rich bullets', richBullets],
      ['nested bullets', nestedBullets],
      ['quoted bullets', quotedBullets],
      ['the reply, repeated', (count) => Array.from({ length: count }, () => REPLY).join('\n\n')],
    ];

    for (const [name, make] of replies) {
      const source = largest(make);

      expect(source.length, name).toBeGreaterThan(19_000);
      expect(normaliseView(ui.stack(ui.markdown(source))).ok, name).toBe(true);
    }
  });

  it('refuses what fits as no fit, at the markdown, as too_big', () => {
    // 150 code blocks: a stack holds 100, and a code block is never merged into text.
    const codeBlocks = '```\nx\n```\n\n'.repeat(150);
    const result = normaliseView(ui.stack(ui.markdown(codeBlocks)));

    expect(result).toEqual({ ok: false, issues: [{ path: 'root.children.0', code: 'too_big' }] });
  });
});

describe('what is written as lines of text keeps where a link went', () => {
  /**
   * A markdown with `room` levels left below its stack: under 2 every list in it is the lines of
   * a text; at 2 a list is a list and its items are one level, so each is the lines of a text.
   */
  const withRoom = (room: number, source: string) => {
    let node: ReturnType<typeof ui.markdown> | ReturnType<typeof ui.stack> = ui.markdown(source);

    for (let level = 0; level < 7 - room; level += 1) node = ui.stack(node);

    const result = normaliseView(node);

    if (!result.ok) throw new Error(JSON.stringify(result.issues));

    return JSON.stringify(result.view);
  };

  it.each([1, 2])(
    'keeps a link in a table inside a flattened list item as a link run (%i levels left)',
    (room) => {
      const view = withRoom(
        room,
        '- item\n\n  | a | b |\n  | - | - |\n  | [here](https://e.com/table) | 2 |',
      );

      expect(view).toContain('"href":{"url":"https://e.com/table"}');
      expect(view).toContain('here');
    },
  );

  it('keeps the URL of a link past the run cap visible as text', () => {
    const view = withRoom(2, `- ${'**w** '.repeat(70)}[tail](https://e.com/tail)`);

    expect(view).toContain('tail (https://e.com/tail)');
  });
});

describe('the fits cost no more than a plain document, times the bound', () => {
  it.each([
    ['300 rich bullets', richBullets(300)],
    ['120 nested groups', nestedBullets(120)],
    ['400 quoted bullets', quotedBullets(400)],
    ['a source refused as every fit', '```\nx\n```\n\n'.repeat(150)],
  ])('answers %s within the bound', (_name, source) => {
    const timing = measureSource(source);

    expect(isTooSlow(timing), describeTiming(timing)).toBe(false);
  });
});

describe('any dense mix of texts, lists and quotes within the caps is accepted', () => {
  /** A line of a reply: rich text, a bullet, a nested bullet, a quote line, a numbered step. */
  const LINES = [
    (n: number) =>
      `Some **bold** words, a [link](https://example.com/${String(n)}) and \`code ${String(n)}\`.`,
    (n: number) => `- **item ${String(n)}** [docs](https://example.com/d/${String(n)}) \`cmd\``,
    (n: number) => `  - nested ${String(n)} with *emphasis*`,
    (n: number) => `> quoted ${String(n)} [l](https://e.com/${String(n)})`,
    (n: number) => `${String(n)}. step ${String(n)} with \`code\``,
    (n: number) => `    - deeper ${String(n)}`,
  ];

  // 120 dense replies are converted: seconds here, past the default limit on a loaded CI runner.
  it(
    'is never refused for its size or structure: every seed is accepted',
    { timeout: 180_000 },
    () => {
      const refused: string[] = [];

      for (let seed = 1; seed <= 120; seed += 1) {
        const random = seeded(seed);
        const count = 20 + Math.floor(random() * 380);
        const source = Array.from({ length: count }, (_, index) => {
          const line = LINES[Math.floor(random() * LINES.length)];

          return `${line?.(index) ?? ''}${random() < 0.1 ? '\n' : ''}`;
        }).join('\n');
        const result = normaliseView(ui.stack(ui.markdown(source.slice(0, MAX_MARKDOWN_CHARS))));

        if (!result.ok) refused.push(`seed ${String(seed)}: ${JSON.stringify(result.issues)}`);
      }

      expect(refused).toEqual([]);
    },
  );
});
