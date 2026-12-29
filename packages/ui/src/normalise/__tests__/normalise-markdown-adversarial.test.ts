/**
 * The hard guarantee of the markdown rule's time: every source of at most 20,000 characters is
 * answered (accepted or refused) within a bounded time, whatever it is built of. The sources here
 * are random mixes of the constructs that make a parser slow, seeded so a failure repeats, plus
 * the worst a source may be at each cap. The parser is quadratic on several of them, so the proof
 * is the caps in `normalise-markdown.constants.ts` (counted before the parser runs); this is the
 * test that the caps are enough, and the one to extend when a construct is found that is not.
 *
 * "Bounded" is a ratio, not a number of milliseconds: each source is timed against a plain
 * document normalised in the same run (`testing/markdown-timing.fake.ts`), so a slow or loaded
 * machine slows both and the test still holds, and a quadratic case (hundreds of times a plain
 * document) still fails.
 */
import { describe, expect, it } from 'vitest';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { MAX_MARKDOWN_CHARS } from '../../authoring/authoring.constants.js';
import {
  describeTiming,
  isTooSlow,
  measureAgainstReference,
  measureSource,
} from '../../testing/markdown-timing.fake.js';
import { seeded } from '../../testing/seeded-random.fake.js';

const SEEDS = 60;
/** A CI runner parses about nine times slower than a developer's machine, and each input is timed. */
const SWEEP_TIMEOUT_MS = 180_000;

/** Constructs that are slow to parse, each a short string that is repeated. */
const PARTS = [
  '> a\n',
  '> > > - a\n',
  '- a\n',
  '- - - - a\n',
  '1. a\n',
  `${'- '.repeat(16)}a\n`,
  `${'> '.repeat(16)}a\n`,
  'b\n',
  '  b\n',
  '\n',
  '    x\n',
  '[a](',
  '[a](b) ',
  '[a][b] ',
  '![a](b) ',
  '<http://a.b> ',
  '*a _b ',
  '**a __b ',
  '~a ~~b ',
  '`a ',
  '``a ',
  'a\n===\n',
  'a\n---\n',
  '---\n',
  '|a|b|\n',
  '|a|b|\n|-|-|\n',
  '```\n',
  '~~~\n',
  '<a b="c">',
  '<!-- ',
  '&amp;',
  '[a]: b\n',
  'a  \n',
  'a\\\n',
  '# h\n',
];

/** A source of up to 20,000 characters: one to four constructs, each repeated for a share of it. */
function randomSource(seed: number): string {
  const random = seeded(seed);
  const kinds = 1 + Math.floor(random() * 4);
  const chosen = Array.from(
    { length: kinds },
    () => PARTS[Math.floor(random() * PARTS.length)] ?? 'a',
  );
  const share = Math.floor(MAX_MARKDOWN_CHARS / kinds);
  const blocks = chosen.map((part) => part.repeat(Math.ceil(share / part.length)).slice(0, share));

  // Sometimes the blocks are interleaved by line, so containers and lazy lines meet each other.
  if (random() < 0.4) return blocks.join('').slice(0, MAX_MARKDOWN_CHARS);

  const lines = blocks.map((block) => block.split('\n'));
  const longest = Math.max(...lines.map((one) => one.length));

  return Array.from({ length: longest }, (_, index) => lines.map((one) => one[index] ?? ''))
    .flat()
    .join('\n')
    .slice(0, MAX_MARKDOWN_CHARS);
}

describe('the markdown rule answers every source within the time budget', () => {
  it(
    `takes at most a fixed multiple of a plain document for each of ${String(SEEDS)} random mixes of slow constructs`,
    () => {
      const slow: string[] = [];
      let accepted = 0;
      let refused = 0;

      for (let seed = 1; seed <= SEEDS; seed += 1) {
        const source = randomSource(seed);
        const timing = measureSource(source);
        const issues = timing.value.ok ? [] : timing.value.issues;
        const stray = issues.filter(({ path }) => !path.startsWith('root.children.0'));

        accepted += timing.value.ok ? 1 : 0;
        refused += timing.value.ok ? 0 : 1;

        if (isTooSlow(timing) || stray.length > 0) {
          slow.push(
            `seed ${String(seed)}: ${describeTiming(timing)}, ${JSON.stringify(source.slice(0, 90))}`,
          );
        }
      }

      expect(slow).toEqual([]);
      // Both outcomes occur, so the test is neither all refusals nor nothing the caps touch.
      expect(accepted).toBeGreaterThan(4);
      expect(refused).toBeGreaterThan(4);
    },
    SWEEP_TIMEOUT_MS,
  );

  it(
    'takes at most that multiple for any one construct repeated to the authoring cap',
    () => {
      const slow = PARTS.flatMap((part) => {
        const source = part
          .repeat(Math.ceil(MAX_MARKDOWN_CHARS / part.length))
          .slice(0, MAX_MARKDOWN_CHARS);
        const timing = measureSource(source);

        return isTooSlow(timing) ? [`${JSON.stringify(part)}: ${describeTiming(timing)}`] : [];
      });

      expect(slow).toEqual([]);
    },
    SWEEP_TIMEOUT_MS,
  );

  it('answers a source one character over the authoring cap without parsing it', () => {
    const timing = measureSource('>'.repeat(MAX_MARKDOWN_CHARS + 1));

    expect(timing.value.ok).toBe(false);
    expect(isTooSlow(timing), describeTiming(timing)).toBe(false);
    // It is refused before the parser: a small part of what a plain document costs.
    expect(timing.took).toBeLessThan(timing.reference);
  });

  it('can fail: the bound it holds the rule to is one that a quadratic parse is over', () => {
    // The parser alone, on 8,000 lazy-continuation lines the caps would have refused: quadratic,
    // about 100 times a plain document (about 500 for the 10,000 lines of a full source).
    const timing = measureAgainstReference(() => fromMarkdown(`> a\n${'b\n'.repeat(8000)}`));

    expect(isTooSlow(timing), describeTiming(timing)).toBe(true);
  });
});
