import { describe, expect, it } from 'vitest';
import { validateView as validateWire } from '@sheavly/protocol/view/view-validate.utils';
import type { ViewComponent, ViewIssue } from '@sheavly/protocol/view/view.types';
import { ui } from '../../builders/builders.utils.js';
import { describeTiming, isTooSlow, measureSource } from '../../testing/markdown-timing.fake.js';
import { renderText } from '../../testing/views.fake.js';
import { normaliseView, normaliseWithRules } from '../normalise.utils.js';
import { createMarkdownMemo, sharedMarkdownMemo } from '../normalise-markdown-memo.utils.js';
import { markdownRule } from '../normalise-markdown.utils.js';

type Found = Record<string, unknown>;

/** The wire view of one markdown, inside a stack. */
function wireOf(source: string): ViewComponent {
  const result = normaliseView(ui.stack(ui.markdown(source)));

  if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.issues)}`);

  return result.view;
}

function issuesOf(source: string): ViewIssue[] {
  const result = normaliseView(ui.stack(ui.markdown(source)));

  if (result.ok) throw new Error('expected a refusal');

  return result.issues;
}

/** Every object of a tree, depth first, without recursion. */
function everyNode(root: unknown): Found[] {
  const found: Found[] = [];
  const pending: unknown[] = [root];

  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    if (Array.isArray(item)) pending.push(...(item as unknown[]).toReversed());
    else if (typeof item === 'object' && item !== null) {
      found.push(item as Found);
      pending.push(...(Object.values(item) as unknown[]).toReversed());
    }
  }

  return found;
}

const hrefs = (view: unknown) => everyNode(view).flatMap((node) => (node.href ? [node.href] : []));

const runText = (view: unknown) =>
  everyNode(view)
    .flatMap(({ text }) => (typeof text === 'string' ? [text] : []))
    .join('');

describe('the markdown rule: what it makes', () => {
  it('is core components only: nothing of type markdown, and the wire accepts it', () => {
    const view = wireOf(
      '# T\n\ntext **b**\n\n- a\n- b\n\n| a |\n|---|\n| 1 |\n\n---\n\n```ts\nx\n```',
    );

    expect(everyNode(view).filter(({ type }) => type === 'markdown')).toEqual([]);
    expect(validateWire(view)).toEqual([]);
  });

  it('makes a stack that has the id and alt of the markdown', () => {
    const result = normaliseView(ui.markdown({ id: 'note', alt: 'A note', source: 'x' }));

    expect(result).toEqual({
      ok: true,
      view: {
        id: 'note',
        alt: 'A note',
        type: 'stack',
        children: [{ type: 'text', content: [{ text: 'x' }] }],
      },
    });
  });

  it('makes runs for emphasis, and keeps the markers of a strikethrough', () => {
    expect(wireOf('a **b** *c* `d` ~~e~~')).toMatchObject({
      children: [
        {
          type: 'stack',
          children: [
            {
              type: 'text',
              content: [
                { text: 'a ' },
                { text: 'b', strong: true },
                { text: ' ' },
                { text: 'c', em: true },
                { text: ' ' },
                { text: 'd', code: true },
                { text: ' ~~e~~' },
              ],
            },
          ],
        },
      ],
    });
  });

  it('puts what follows a heading in its section, up to the next heading, whose section is its sibling', () => {
    const [root] = (wireOf('# A\na\n## B\nb\n#### C\nc') as { children: Found[] }).children;
    const sections = (root as { children: Found[] }).children;

    // Siblings, not nested: a heading costs one level of depth whatever the document holds.
    expect(sections.map(({ type, level }) => [type, level])).toEqual([
      ['section', 1],
      ['section', 2],
      ['section', 3],
    ]);
    expect(sections[1]).toMatchObject({ title: [{ text: 'B' }], children: [{ type: 'text' }] });
    expect(sections[2]).toMatchObject({ title: [{ text: 'C' }] });
  });

  it('keeps what comes before the first heading outside any section', () => {
    const [root] = (wireOf('intro\n\n# A\na') as { children: Found[] }).children;

    expect((root as { children: Found[] }).children.map(({ type }) => type)).toEqual([
      'text',
      'section',
    ]);
  });

  it('gives each table its own row ids, even for the same markdown twice', () => {
    const table = '|a|\n|-|\n|1|\n|2|';
    const result = normaliseView(ui.stack(ui.markdown(table), ui.markdown(table)));

    if (!result.ok) throw new Error('refused');

    const ids = everyNode(result.view).flatMap((node) =>
      node.type === 'table' ? (node.rows as { id: string }[]).map(({ id }) => id) : [],
    );

    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
  });

  it('only gives a language that the wire accepts, lower case', () => {
    const languages = everyNode(wireOf('```TS\na\n```\n\n```not a lang!\nb\n```\n\n```\nc\n```'))
      .filter(({ type }) => type === 'code')
      .map(({ language }) => language);

    expect(languages).toEqual(['ts', 'not', undefined]);
  });
});

describe('the markdown rule: links, images and HTML', () => {
  it('keeps a link run for http, https and mailto only', () => {
    const view = wireOf('[a](http://e.com) [b](https://e.com) [c](mailto:x@e.com)');

    expect(hrefs(view)).toEqual([
      { url: 'http://e.com' },
      { url: 'https://e.com' },
      { url: 'mailto:x@e.com' },
    ]);
  });

  it.each([
    ['javascript', '[go](javascript:alert(1))'],
    ['JavaScript in capitals', '[go](JAVASCRIPT:alert(1))'],
    ['an entity in the scheme', '[go](java&#115;cript:alert(1))'],
    ['data', '[go](data:text/html,<b>x)'],
    ['file', '[go](file:///etc/passwd)'],
    ['vbscript', '[go](vbscript:x)'],
    ['a relative path', '[go](/a/b)'],
    ['a scheme-relative URL', '[go](//evil.com)'],
    ['a URL with a space', '[go](<https://a b>)'],
    ['a reference to javascript', '[go][r]\n\n[r]: javascript:alert(1)'],
    ['an image of javascript', '![go](javascript:alert(1))'],
  ])('keeps %s as literal text, never a link run', (_name, source) => {
    const view = wireOf(source);

    expect(hrefs(view)).toEqual([]);
    expect(renderText(ui.markdown(source))).toContain('go');
  });

  it.each([
    ['a host as the text', '[bank.com](https://evil.com/login)', 'bank.com (evil.com)'],
    [
      'a URL as the text',
      '[https://bank.com/login](https://evil.com/x)',
      'https://bank.com/login (evil.com)',
    ],
    [
      'a sub-domain as the text',
      '[docs.example.com](https://example.com)',
      'docs.example.com (example.com)',
    ],
    [
      'text with a host in it',
      '[go to bank.com now](http://evil.com)',
      'go to bank.com now (evil.com)',
    ],
    ['an image alt', '![bank.com](https://evil.com/i.png)', 'bank.com (evil.com)'],
    ['a mail address', '[bank.com](mailto:me@evil.com)', 'bank.com (evil.com)'],
    ['the host in capitals', '[BANK.COM](https://Evil.COM/x)', 'BANK.COM (evil.com)'],
  ])('says where a link goes when its text names another host: %s', (_name, source, text) => {
    // The run text, not `viewText`: that prints every link's URL after its text already; the
    // note puts the host in the text itself, for a UI that shows a destination only on hover.
    expect(runText(wireOf(source))).toBe(text);
    expect(hrefs(wireOf(source))).toHaveLength(1);
  });

  it.each([
    ['the same host', '[example.com](https://example.com/docs)'],
    ['the same host with www', '[www.example.com](https://example.com)'],
    ['the same host in capitals', '[Example.com](https://EXAMPLE.com)'],
    ['an autolink', '<https://example.com/auto>'],
    ['text with no host', '[the docs](https://evil.com)'],
    ['a version number', '[v1.2.3](https://example.com)'],
    ['a mail address text', '[me@example.com](mailto:me@example.com)'],
  ])('adds nothing to a link whose text is %s', (_name, source) => {
    expect(JSON.stringify(wireOf(source))).not.toContain('"text":" (');
  });

  it('writes the real host beside the link as text, never as a second link', () => {
    const view = wireOf('[bank.com](https://evil.com)');

    expect(hrefs(view)).toEqual([{ url: 'https://evil.com' }]);
    expect(JSON.stringify(view)).toContain('"text":" (evil.com)"');
  });

  it('reads only the start of a long link text for a host, in linear time', () => {
    const timing = measureSource(`[${'a.'.repeat(5000)}1](https://evil.com)`);

    expect(isTooSlow(timing), describeTiming(timing)).toBe(false);
  });

  it('refuses a URL over the length of a link as text', () => {
    expect(hrefs(wireOf(`[a](https://e.com/${'x'.repeat(2100)})`))).toEqual([]);
  });

  it('makes an image a link run labelled with its alt, with no image component', () => {
    const view = wireOf('![the logo](https://e.com/l.png)');

    expect(hrefs(view)).toEqual([{ url: 'https://e.com/l.png' }]);
    expect(everyNode(view).filter(({ type }) => type === 'image')).toEqual([]);
    expect(renderText(ui.markdown('![the logo](https://e.com/l.png)'))).toContain('the logo');
  });

  it('shows raw HTML as visible text in viewText, never as markup', () => {
    const text = renderText(
      ui.markdown('a <b>bold</b> <script>alert(1)</script>\n\n<div onclick="x()">\nblock\n</div>'),
    );

    expect(text).toContain('<b>bold</b>');
    expect(text).toContain('<script>alert(1)</script>');
    expect(text).toContain('<div onclick="x()">');
  });
});

describe('the markdown rule: untrusted characters', () => {
  it('removes controls, bidi and invisible characters as the log rule does', () => {
    const view = wireOf('a\u0000b\u202ec\u200bd\u001b[31me \u0085f\ufeffg `h\u2066i`');
    const texts = everyNode(view).flatMap(({ text }) => (typeof text === 'string' ? [text] : []));

    expect(texts.join('')).toBe('abcd[31me fg hi');
  });

  it('removes them from code blocks and URLs too', () => {
    const view = wireOf('```\nx\u202ey\n```\n\n[l](https://e.com/\u202e)');

    expect(JSON.stringify(view)).not.toMatch(/[\u202e]/);
    expect(hrefs(view)).toEqual([{ url: 'https://e.com/' }]);
  });

  it('reads CRLF and CR as line breaks', () => {
    expect(wireOf('# a\r\nb\rc')).toEqual(wireOf('# a\nb\nc'));
  });
});

describe('the markdown rule: bounds', () => {
  it('takes exactly 20,000 characters and refuses 20,001 at the source', () => {
    expect(normaliseView(ui.stack(ui.markdown('x'.repeat(20_000)))).ok).toBe(true);
    expect(issuesOf('x'.repeat(20_001))).toEqual([
      { path: 'root.children.0.source', code: 'too_big' },
    ]);
  });

  it('refuses a source that is not a string, at the source', () => {
    const view = { type: 'stack', children: [{ type: 'markdown', source: 5, extra: 1 }] };
    const result = normaliseView(view);

    expect(result.ok).toBe(false);
  });

  it('flattens what nests past the wire into indented lines, and never refuses it for depth', () => {
    const text = runText(wireOf('- a\n  - b\n    - c\n      - d\n        - e\n          - f'));

    // Every item is there, the deeper ones as lines with their marker, indented under their item.
    expect(text).toContain('a');
    expect(text).toContain('- f');
    expect(text).toMatch(/\n {2}- e\n {4}- f/);
  });

  it('refuses a markdown only when the author put it on the deepest level, at the markdown', () => {
    const view = (depth: number) => {
      let node: unknown = ui.markdown('# T\n\n- a');

      for (let level = 1; level < depth; level += 1) node = ui.stack(node as never);

      return node;
    };

    const refused = normaliseView(view(8));
    const issues = refused.ok ? [] : refused.issues;

    expect(normaliseView(view(7)).ok).toBe(true);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.code).toBe('too_deep');
    expect(issues[0]?.path).toMatch(/^root(\.children\.0){7}$/);
  });

  it('refuses an expansion past the component count that no fit shrinks, at the markdown', () => {
    // Six sections of 100 code blocks each: 600 components, and a code block is never merged.
    const sections = Array.from(
      { length: 6 },
      (_, index) => `# S${String(index)}\n\n${'```\nx\n```\n\n'.repeat(100)}`,
    ).join('');
    const result = normaliseView(ui.stack(ui.divider(), ui.stack(ui.markdown(sections))));

    expect(result).toEqual({
      ok: false,
      issues: [{ path: 'root.children.1.children.0', code: 'too_big' }],
    });
  });

  it('accepts what is past the size or count of a view as structure, as fewer components', () => {
    // 45 paragraphs of 60 runs are over 48 KiB as runs (2,700 delimiters, under the cap), and a few
    // texts as plain words.
    const source = `${'*a* '.repeat(30)}\n\n`.repeat(45);
    const many = Array.from({ length: 101 }, () => 'p').join('\n\n');

    expect(normaliseView(ui.stack(ui.markdown(source))).ok).toBe(true);
    expect(normaliseView(ui.stack(ui.markdown(many))).ok).toBe(true);
  });

  it('refuses more children than a stack holds that no fit shrinks, and too many columns', () => {
    expect(issuesOf('```\nx\n```\n\n'.repeat(101))).toEqual([
      { path: 'root.children.0', code: 'too_big' },
    ]);
    expect(issuesOf(`|${'a|'.repeat(17)}\n|${'-|'.repeat(17)}`)).toEqual([
      { path: 'root.children.0', code: 'too_big' },
    ]);
  });

  it('splits a long paragraph into runs and texts that the wire takes', () => {
    const view = wireOf(`${'*a* b '.repeat(100)}${'z'.repeat(5000)}`);

    expect(validateWire(view)).toEqual([]);
    expect(everyNode(view).filter(({ type }) => type === 'text').length).toBeGreaterThan(1);
  });
});

describe('the markdown rule: determinism and the memo', () => {
  const source = '# T\n\n- a **b**\n\n| a |\n|---|\n| 1 |\n\n[x](https://e.com)';

  it('gives the same tree for the same source, twice and from a fresh memo', () => {
    const fresh = normaliseWithRules({
      authored: ui.stack(ui.markdown(source)),
      rules: [markdownRule({ memo: createMarkdownMemo() })],
    });

    expect(normaliseView(ui.stack(ui.markdown(source)))).toEqual(
      normaliseView(ui.stack(ui.markdown(source))),
    );
    expect(normaliseView(ui.stack(ui.markdown(source)))).toEqual(fresh);
  });

  it('parses a repeated source once: the second put is a hit', () => {
    const memo = createMarkdownMemo();
    const rules = [markdownRule({ memo })];

    normaliseWithRules({ authored: ui.stack(ui.markdown(source)), rules });
    normaliseWithRules({ authored: ui.stack(ui.markdown(source)), rules });
    normaliseWithRules({ authored: ui.stack(ui.markdown('other')), rules });

    expect(memo.stats()).toMatchObject({ hits: 1, misses: 2, size: 2 });
  });

  it('hits the shared memo that normaliseView uses', () => {
    const unique = `memo probe ${String(Math.random())}`;
    const before = sharedMarkdownMemo.stats();

    normaliseView(ui.stack(ui.markdown(unique)));
    normaliseView(ui.stack(ui.markdown(unique)));

    const after = sharedMarkdownMemo.stats();

    expect(after.misses - before.misses).toBe(1);
    expect(after.hits - before.hits).toBe(1);
  });

  it('never lets a result be changed through the one before it', () => {
    const first = normaliseView(ui.stack(ui.markdown(source)));

    if (!first.ok) throw new Error('refused');

    const before = JSON.stringify(first.view);

    for (const node of everyNode(first.view)) node.type = 'markdown';

    const again = normaliseView(ui.stack(ui.markdown(source)));

    expect(again.ok && JSON.stringify(again.view)).toBe(before);
  });

  it('gives the same output for a markdown that has already been normalised', () => {
    const once = normaliseView(ui.stack(ui.markdown(source)));

    if (!once.ok) throw new Error('refused');

    expect(normaliseView(once.view)).toEqual(once);
  });
});
