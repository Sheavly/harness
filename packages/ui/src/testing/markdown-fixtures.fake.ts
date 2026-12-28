import type { AuthoredComponent } from '../authoring/authoring.types.js';
import { ui } from '../builders/builders.utils.js';
import type { NormaliseFixture } from '../normalise/normalise.types.js';
import { DEEP_REPLY, REPLY } from './markdown-replies.fake.js';

const FENCE = '```';

/** One markdown inside a stack, as an extension writes prose. */
const md = (source: string, props: { id?: string; alt?: string } = {}) =>
  ui.stack(ui.markdown({ ...props, source }));

/** A component under `count` stacks, each inside the one before: it stands on level `count + 1`. */
function below(count: number, component: AuthoredComponent): AuthoredComponent {
  let node = component;

  for (let level = 0; level < count; level += 1) node = ui.stack(node);

  return node;
}

/**
 * The golden inputs of the markdown rule (spec §4.6), one or more for each rule of its row:
 * headings and the sections they scope, nested lists, fences with and without a language, tables,
 * quotes, breaks, links, images and raw HTML, and each way a markdown is refused. Part of
 * `normaliseFixtures()`: adding one changes the recorded output on purpose.
 */
export function markdownFixtures(): NormaliseFixture[] {
  return [
    {
      name: 'markdown: paragraph with strong, em, code and strikethrough',
      authored: md('A **strong** and *em* and ***both*** with `code` and ~~struck~~ words.'),
    },
    {
      name: 'markdown: headings make sections that hold what follows, deeper ones clamp to 3',
      authored: md(
        '# One\nintro\n\n## Two\ntwo text\n\n#### Four\nfour text\n\n##### Five\nfive text\n\n# Next\nlast',
      ),
    },
    {
      name: 'markdown: an empty heading and a heading with styled text',
      authored: md('#\n\n## A *styled* `head`'),
    },
    {
      name: 'markdown: nested unordered and ordered lists',
      authored: md(
        '- one\n  - nested a\n  - nested b\n    1. deep first\n    2. deep second\n- two\n\n1. first\n2. second',
      ),
    },
    {
      name: 'markdown: a list item with several blocks and an empty item',
      authored: md('- first\n\n  second paragraph\n\n  ```js\n  x()\n  ```\n-\n- last'),
    },
    {
      name: 'markdown: fenced code with and without a language, and indented code',
      authored: md(
        `${FENCE}ts\nconst a = 1;\n${FENCE}\n\n${FENCE}\nplain\n  indented\n${FENCE}\n\n${FENCE}Not A Language!\nx\n${FENCE}\n\n    indented code\n    more`,
      ),
    },
    {
      name: 'markdown: a table with alignment, styled cells, an escaped pipe and a short row',
      authored: md(
        '| Name | Count | Note |\n| :--- | ---: | :---: |\n| **a** | 1 | `x` |\n| b \\| c | 22 |\n|  |  | [l](https://example.com) |',
      ),
    },
    {
      name: 'markdown: two tables in one view get different row ids',
      authored: ui.stack(
        ui.markdown('|a|\n|-|\n|1|'),
        ui.markdown('|a|\n|-|\n|1|'),
        ui.text({ content: 'between' }),
      ),
    },
    {
      name: 'markdown: block quotes are stacks of muted text, nested and with a list',
      authored: md('> quoted\n>\n> > deeper\n>\n> - item\n\nafter'),
    },
    {
      name: 'markdown: thematic breaks, hard breaks and soft breaks',
      authored: md('one  \ntwo\nsoft\n\n---\n\nthree\\\nfour\n\n***\n\nend'),
    },
    {
      name: 'markdown: links to http, https and mailto, an autolink and a reference link',
      authored: md(
        '[a](http://example.com/a) [b](https://example.com/b?q=1) [m](mailto:x@example.com) <https://example.com/auto>\n\n[ref][r] and [r]\n\n[r]: https://example.com/ref',
      ),
    },
    {
      name: 'markdown: unsafe and relative link targets are literal text',
      authored: md(
        '[js](javascript:alert(1)) [JS](JaVaScRiPt:alert(1)) [data](data:text/html,x) [file](file:///etc/passwd) [rel](/path) [anchor](#top) [space](<https://a b>) [tab](java&#9;script:x)',
      ),
    },
    {
      name: 'markdown: a link whose text names another host is followed by the real host',
      authored: md(
        '[bank.com](https://evil.example/login) [https://bank.com/x](https://evil.example) ![bank.com](https://evil.example/i.png) [example.com](https://www.example.com/same) [the docs](https://example.com)',
      ),
    },
    {
      name: 'markdown: images are link runs labelled with their alt',
      authored: md(
        '![logo](https://example.com/logo.png) ![](https://example.com/n.png) ![bad](javascript:x) ![ref][i]\n\n[i]: https://example.com/i.png',
      ),
    },
    {
      name: 'markdown: raw HTML is literal text, inline and block',
      authored: md(
        'inline <b>bold</b> and <script>alert(1)</script> text\n\n<div class="x">\nblock <i>html</i>\n</div>\n\n<!-- comment -->',
      ),
    },
    {
      name: 'markdown: entities and escapes are decoded',
      authored: md('&amp; &lt;b&gt; \\*not em\\* &copy;'),
    },
    {
      name: 'markdown: control, bidi and zero-width characters are removed',
      authored: md(
        'a\u0000b\u202ec\u200bd\u200de [x](https://example.com/\u202e) \u001b[31mred\r\nnext\r\n',
      ),
    },
    {
      name: 'markdown: id and alt go to the stack, and an empty source is an empty stack',
      authored: ui.stack(
        ui.markdown({ id: 'empty', source: '' }),
        ui.markdown({ id: 'note', alt: 'A note', source: 'x' }),
      ),
    },
    {
      name: 'markdown: a long paragraph splits into runs and texts within the wire caps',
      authored: md(`${'w '.repeat(1500)}\n\n${'*a* b '.repeat(40)}`),
    },
    {
      name: 'markdown: markdown inside a section, a list and next to a log',
      authored: ui.stack(
        ui.section({ title: 'Notes' }, ui.markdown('# Inner\ntext')),
        ui.list(ui.markdown('- a'), ui.log({ lines: [{ text: 'x' }] })),
      ),
    },
    {
      name: 'refusal: a markdown over the 20,000 character cap is at its source',
      authored: md('x'.repeat(20_001)),
    },
    {
      name: 'refusal: a markdown that expands past the view size is at the markdown',
      authored: ui.stack(ui.divider(), md(`${'*a* '.repeat(64)}\n\n`.repeat(70))),
    },
    {
      name: 'markdown: a reply with headings, bullets four deep, steps, code, a table and a quote',
      authored: md(REPLY),
    },
    {
      name: 'markdown: the same reply inside a section inside a stack',
      authored: ui.stack(ui.section({ title: 'Answer' }, ui.markdown(REPLY))),
    },
    {
      name: 'markdown: nesting past the wire is flattened into indented lines, never dropped',
      authored: md(DEEP_REPLY),
    },
    {
      name: 'markdown: a heading with no room for a section is a bold text',
      authored: below(6, ui.markdown('# Title\n\n- a\n  - b')),
    },
    {
      name: 'refusal: a markdown standing on the deepest depth has no room, at the markdown',
      authored: below(7, ui.markdown('# Title\n\n- a')),
    },
    {
      name: 'refusal: too many table columns is at the markdown',
      authored: md(`|${'a|'.repeat(17)}\n|${'-|'.repeat(17)}\n`),
    },
    {
      name: 'refusal: container nesting past the bound is at the markdown',
      authored: md(`${'> '.repeat(20)}x`),
    },
    {
      name: 'refusal: a markdown with a wrong shape is at the markdown',
      authored: { type: 'stack', children: [{ type: 'markdown', source: 5 }] },
    },
  ];
}
