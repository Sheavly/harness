import { describe, expect, it } from 'vitest';
import { ui } from '../../builders/builders.utils.js';
import { describeTiming, isTooSlow, measureSource } from '../../testing/markdown-timing.fake.js';
import { normaliseView } from '../normalise.utils.js';
import {
  MAX_MARKDOWN_DELIMITERS,
  MAX_MARKDOWN_LAZY_LINES,
  MAX_MARKDOWN_LINES,
  MAX_MARKDOWN_MARKERS,
  MAX_MARKDOWN_RULE_LINES,
} from '../normalise-markdown.constants.js';
import { cleanMarkdownSource } from '../normalise-markdown-clean.utils.js';

const TICK = '`';

/**
 * Source text that makes a markdown parser slow or deep. Each is cut to the authoring cap. The
 * unbounded parse of several of these takes seconds (see `normalise-markdown.constants.ts`).
 */
const PATHOLOGICAL: Record<string, string> = {
  'quotes on one line': '>'.repeat(20_000),
  'quotes with spaces': '> '.repeat(10_000),
  'quotes on many lines': ('> '.repeat(100) + 'x\n').repeat(100),
  'quotes and lists': '> - '.repeat(5000),
  'lists and quotes': '- > '.repeat(5000),
  'bullets on one line': '- '.repeat(10_000),
  'lists indented a level deeper each line': Array.from(
    { length: 140 },
    (_, index) => `${' '.repeat(index)}- x`,
  ).join('\n'),
  'ordered lists nested': '1. '.repeat(6000),
  'emphasis opened and never closed': '*a '.repeat(6600),
  'emphasis of mixed delimiters': '*_'.repeat(10_000),
  'emphasis nested deeper than any view': `${'*a **b '.repeat(40)}${'c** a* '.repeat(40)}`,
  'only delimiters': '*'.repeat(20_000),
  'strikethrough openers': '~a'.repeat(10_000),
  'brackets opened': '['.repeat(20_000),
  'link labels': '[a]'.repeat(6000),
  'links never closed': '[a](b '.repeat(3000),
  'one long link line': `[${'a'.repeat(19_000)}](http://x.example)`,
  'one very long URL': `[a](https://e.com/${'x'.repeat(19_000)})`,
  'a table of 5,000 columns': `${'|a'.repeat(5000)}|\n${'|-'.repeat(5000)}|\n${'|b'.repeat(3000)}`,
  'a table of 2,500 rows': `|a|b|\n|-|-|\n${'|1|2|\n'.repeat(2500)}`,
  'many backtick runs': TICK.repeat(10_000) + 'a' + TICK.repeat(9999),
  'alternating backticks': `${TICK}a`.repeat(10_000),
  'angle brackets': '<'.repeat(20_000),
  'unclosed tags': '<a '.repeat(6600),
  'setext underlines': 'a\n=\n'.repeat(5000),
  'thematic breaks': '---\n'.repeat(5000),
  'reference definitions': '[a]: b\n'.repeat(2800),
  'hard breaks': 'a  \n'.repeat(5000),
  entities: '&amp;'.repeat(4000),
  'blank lines': '\n'.repeat(20_000),
  'unclosed fences': '```\n'.repeat(5000),
  'one huge indented line': `${' '.repeat(19_990)}x`,
  // Lazy continuation: lines with no marker after a container line, at any depth.
  'lazy lines after a quote': `> a\n${'b\n'.repeat(9998)}`,
  'lazy lines after a list': `- a\n${'b\n'.repeat(9998)}`,
  'lazy lines after deep containers': `${'> - '.repeat(8)}a\n${'b\n'.repeat(9000)}`,
  'markers on every line, five deep': '- - - - - a\n'.repeat(1666),
  'markers on every line, fifteen deep': `${'- '.repeat(15)}a\n`.repeat(600),
  'a bullet on every line': '- a\n'.repeat(5000),
  'a link opener, five thousand times': '[a]('.repeat(5000),
  // The worst a source may be and still reach the parser: each at its cap.
  'delimiters at the cap': '*_'.repeat(MAX_MARKDOWN_DELIMITERS / 2),
  'strikethrough at the cap': '~a'.repeat(MAX_MARKDOWN_DELIMITERS / 2),
  'rule lines at the cap': 'a\n=\n'.repeat(MAX_MARKDOWN_RULE_LINES),
  'lines at the cap': 'a\n'.repeat(MAX_MARKDOWN_LINES - 1),
  'lazy lines at the cap': `> a\n${'b\n'.repeat(MAX_MARKDOWN_LAZY_LINES)}`,
  'markers at the cap, spread over lines': '- - - a\n'.repeat(MAX_MARKDOWN_MARKERS / 3),
  'markers at the cap, on few lines': `${'> '.repeat(16)}a\n`.repeat(MAX_MARKDOWN_MARKERS / 16),
};

describe('the markdown rule on hostile input', () => {
  // "Quickly" is a multiple of a plain document normalised in the same run, not a number of
  // milliseconds (see `testing/markdown-timing.fake.ts`): a slow or loaded machine slows both.
  it.each(Object.entries(PATHOLOGICAL))('answers %s quickly and without throwing', (_name, raw) => {
    const timing = measureSource(raw.slice(0, 20_000));
    const { value: result } = timing;

    expect(isTooSlow(timing), describeTiming(timing)).toBe(false);

    // Accepted, or refused with every issue at the markdown component and nowhere else.
    const issues = result.ok ? [] : result.issues;

    expect(result.ok || issues.length > 0).toBe(true);
    expect(issues.filter(({ path }) => !path.startsWith('root.children.0'))).toEqual([]);
  });

  it('refuses nesting too deep as too_deep at the markdown, before parsing it', () => {
    for (const source of ['>'.repeat(40), '> - '.repeat(20), `${'- '.repeat(17)}x`]) {
      expect(normaliseView(ui.stack(ui.markdown(source)))).toEqual({
        ok: false,
        issues: [{ path: 'root.children.0', code: 'too_deep' }],
      });
    }
  });

  it('refuses a table or tree that cannot fit the wire as a value, never a throw', () => {
    const wide = `|${'a|'.repeat(20)}\n|${'-|'.repeat(20)}`;
    const tall = `|a|\n|-|\n${'|1|\n'.repeat(600)}`;

    for (const source of [wide, tall]) {
      const result = normaliseView(ui.stack(ui.markdown(source)));

      expect(result).toEqual({ ok: false, issues: [{ path: 'root.children.0', code: 'too_big' }] });
    }
  });

  it('never puts a character of the source in an issue', () => {
    const result = normaliseView(ui.stack(ui.markdown(`${'> '.repeat(30)}SECRET`)));

    expect(JSON.stringify(result)).not.toContain('SECRET');
  });
});

describe('cleaning a markdown source', () => {
  it('turns CRLF and CR into LF and removes what the escape rule removes', () => {
    expect(cleanMarkdownSource('a\r\nb\rc\u0000\u202e\u200b\u200d\t\u0085d')).toBe(
      'a\nb\nc\u200d\td',
    );
  });

  it('replaces a lone surrogate, so the parser never sees one', () => {
    expect(cleanMarkdownSource('a\ud800b')).toBe('a\ufffdb');
  });
});
