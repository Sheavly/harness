import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MAX_MARKDOWN_CHARS } from '../../authoring/authoring.constants.js';
import {
  MAX_MARKDOWN_DELIMITERS,
  MAX_MARKDOWN_LAZY_LINES,
  MAX_MARKDOWN_LINE_NESTING,
  MAX_MARKDOWN_LINES,
  MAX_MARKDOWN_MARKERS,
  MAX_MARKDOWN_RULE_LINES,
} from '../normalise-markdown.constants.js';
import { markdownBudgetIssue } from '../normalise-markdown-budget.utils.js';
import { cleanMarkdownSource } from '../normalise-markdown-clean.utils.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');

/** Each cap: the most a source may hold, and one more. A cap that is not enforced fails here. */
const CAPS = [
  {
    name: 'lines',
    code: 'too_big',
    // One more line than the cap holds (a final newline is the end of a line, not a line).
    atCap: 'a\n'.repeat(MAX_MARKDOWN_LINES - 1),
    pastCap: 'a\n'.repeat(MAX_MARKDOWN_LINES),
  },
  {
    name: 'container markers in all',
    code: 'too_big',
    atCap: '- - - a\n'.repeat(MAX_MARKDOWN_MARKERS / 3),
    pastCap: `${'- - - a\n'.repeat(MAX_MARKDOWN_MARKERS / 3)}- a`,
  },
  {
    name: 'lines continuing a container with no marker',
    code: 'too_big',
    atCap: `> a\n${'b\n'.repeat(MAX_MARKDOWN_LAZY_LINES)}`,
    pastCap: `> a\n${'b\n'.repeat(MAX_MARKDOWN_LAZY_LINES + 1)}`,
  },
  {
    name: 'emphasis delimiters',
    code: 'too_big',
    atCap: '*'.repeat(MAX_MARKDOWN_DELIMITERS),
    pastCap: '*'.repeat(MAX_MARKDOWN_DELIMITERS + 1),
  },
  {
    name: 'rule lines',
    code: 'too_big',
    atCap: '---\n'.repeat(MAX_MARKDOWN_RULE_LINES),
    pastCap: '---\n'.repeat(MAX_MARKDOWN_RULE_LINES + 1),
  },
  {
    name: 'container markers on one line',
    code: 'too_deep',
    atCap: `${'> '.repeat(MAX_MARKDOWN_LINE_NESTING)}x`,
    pastCap: `${'> '.repeat(MAX_MARKDOWN_LINE_NESTING + 1)}x`,
  },
] as const;

describe('the markdown budget: the caps are the ones the docs and the time budget are measured for', () => {
  // The tests below build their inputs from the constants, so a cap raised or removed would move
  // them with it; this pin does not. Raising one means measuring again (the adversarial test) and
  // changing the numbers in `docs/normalisation.md`.
  it('has the documented values', () => {
    expect({
      lines: MAX_MARKDOWN_LINES,
      markers: MAX_MARKDOWN_MARKERS,
      lazy: MAX_MARKDOWN_LAZY_LINES,
      delimiters: MAX_MARKDOWN_DELIMITERS,
      ruleLines: MAX_MARKDOWN_RULE_LINES,
      lineNesting: MAX_MARKDOWN_LINE_NESTING,
    }).toEqual({
      lines: 2000,
      markers: 3000,
      lazy: 1000,
      delimiters: 3000,
      ruleLines: 500,
      lineNesting: 16,
    });
  });
});

describe('the markdown budget: every cap holds, to the unit', () => {
  it.each(CAPS)('takes the most $name and refuses one more', ({ atCap, pastCap, code }) => {
    expect(markdownBudgetIssue(atCap)).toBeUndefined();
    expect(markdownBudgetIssue(pastCap)).toBe(code);
  });

  it('counts a lazy line only after a container line and before a blank line', () => {
    const lazy = 'b\n'.repeat(MAX_MARKDOWN_LAZY_LINES + 1);

    expect(markdownBudgetIssue(`a\n${lazy}`)).toBeUndefined();
    expect(markdownBudgetIssue(`> a\n\n${lazy}`)).toBeUndefined();
    expect(markdownBudgetIssue(`> a\n${lazy}`)).toBe('too_big');
    expect(markdownBudgetIssue(`1. a\n${lazy}`)).toBe('too_big');
    expect(markdownBudgetIssue(`-\n${lazy}`)).toBe('too_big');
    // A line of no-break spaces is text to CommonMark, so it continues the quote.
    expect(markdownBudgetIssue(`> a\n${'\u00a0\n'.repeat(MAX_MARKDOWN_LAZY_LINES + 1)}`)).toBe(
      'too_big',
    );
  });

  it('sees a marker with nothing after it, and reads a source it is given as it is', () => {
    expect(markdownBudgetIssue('>\n'.repeat(MAX_MARKDOWN_MARKERS + 1))).toBe('too_big');
    expect(markdownBudgetIssue('-\n'.repeat(MAX_MARKDOWN_MARKERS + 1))).toBe('too_big');
    expect(markdownBudgetIssue('')).toBeUndefined();
  });
});

describe('what the caps refuse, and what they do not', () => {
  it('takes ordinary prose, code with symbols, a long list and sixteen levels of quoting', () => {
    expect(markdownBudgetIssue('a_b and c_d, 2 * 3 = 6\n\n- x\n  - y\n\n> q\n')).toBeUndefined();
    expect(markdownBudgetIssue(`${'> '.repeat(16)}x`)).toBeUndefined();
    expect(
      markdownBudgetIssue(Array.from({ length: 1000 }, (_, i) => `- item ${i}`).join('\n')),
    ).toBeUndefined();
  });

  it('takes a hand-wrapped list that has a blank line between its items', () => {
    const wrapped = Array.from(
      { length: 300 },
      (_, i) => `- item ${i}\nwrapped on\nthree lines`,
    ).join('\n\n');

    expect(markdownBudgetIssue(wrapped)).toBeUndefined();
  });

  it('refuses what is not a document: 20,000 characters of single-word lines, a thousand wrapped lines in one list', () => {
    expect(markdownBudgetIssue('a\n'.repeat(10_000))).toBe('too_big');
    expect(markdownBudgetIssue(`- a\n${'wrapped line\n'.repeat(1001)}`)).toBe('too_big');
  });

  /** Markdown documents of this repository: what a real README, guide or spec looks like. */
  const documents = () => {
    const found: string[] = [path.join(REPO_ROOT, 'README.md'), path.join(REPO_ROOT, 'AGENTS.md')];

    for (const folder of ['docs', 'packages/ui/docs', 'packages/protocol/docs']) {
      const dir = path.join(REPO_ROOT, folder);

      if (existsSync(dir)) {
        found.push(
          ...readdirSync(dir)
            .filter((file) => file.endsWith('.md'))
            .map((file) => path.join(dir, file)),
        );
      }
    }

    for (const workspace of readdirSync(path.join(REPO_ROOT, 'packages'))) {
      found.push(path.join(REPO_ROOT, 'packages', workspace, 'README.md'));
    }

    return found.filter((file) => existsSync(file));
  };

  it('takes every README, guide and spec of this repository, cut to the authoring cap', () => {
    const files = documents();
    const refused = files.flatMap((file) => {
      const source = readFileSync(file, 'utf8').slice(0, MAX_MARKDOWN_CHARS);
      const issue = markdownBudgetIssue(cleanMarkdownSource(source));

      return issue === undefined ? [] : [`${path.relative(REPO_ROOT, file)}: ${issue}`];
    });

    expect(files.length).toBeGreaterThan(20);
    expect(refused).toEqual([]);
  });
});
