import type { CoreComponentType } from '../view.types.js';

const FILE = '11111111-1111-4111-8111-111111111111';
const manyRows = Array.from({ length: 22 }, (_, index) => ({
  id: `r${index + 1}`,
  cells: { n: index + 1 },
}));

type Cases = { name: string; component: unknown; expected: string }[];

/**
 * The expected plain text (`viewText`) of the layout and content components, one or more cases
 * per component, with the expected strings written out literally. Plain data (`component` is
 * the JSON a view holds, parsed by the test): a UI that is not written in TypeScript can serialise
 * it and use it as conformance fixtures.
 */
export function viewTextContentFixtures(): Record<
  Exclude<CoreComponentType, 'button' | 'form' | 'choice' | 'confirm'>,
  Cases
> {
  return {
    stack: [
      {
        name: 'children in order, no separators',
        component: {
          type: 'stack',
          children: [
            { type: 'text', content: 'Hello' },
            { type: 'divider' },
            { type: 'text', content: 'World' },
          ],
        },
        expected: 'Hello\n---\nWorld',
      },
      { name: 'empty', component: { type: 'stack', children: [] }, expected: '' },
      {
        name: 'an alt replaces the text of its children',
        component: {
          type: 'stack',
          alt: 'Summary of results',
          children: [{ type: 'text', content: 'hidden' }],
        },
        expected: 'Summary of results',
      },
    ],
    section: [
      {
        name: 'title line (level 2 by default) and indented body',
        component: {
          type: 'section',
          title: 'Tests',
          children: [
            { type: 'progress', value: { done: 5, total: 10 }, label: 'tests', state: 'running' },
          ],
        },
        expected: '## Tests\n  [####----] 50% tests (running)',
      },
      {
        name: 'level 3 with an action button',
        component: {
          type: 'section',
          title: 'Deploy',
          level: 3,
          actions: [{ type: 'button', id: 'go', label: 'Go', action: { name: 'go' } }],
          children: [{ type: 'text', content: 'Ready' }],
        },
        expected: '### Deploy\n  [Go]\n  Ready',
      },
    ],
    divider: [{ name: 'a rule', component: { type: 'divider' }, expected: '---' }],
    text: [
      {
        name: 'runs: strong, plain and a link run',
        component: {
          type: 'text',
          content: [
            { text: 'Build', strong: true },
            { text: ' passed, see ', tone: 'success' },
            { text: 'docs', href: { url: 'https://example.com/docs' } },
          ],
        },
        expected: '**Build** passed, see docs <https://example.com/docs>',
      },
      {
        name: 'code and emphasis runs',
        component: {
          type: 'text',
          content: [
            { text: 'run ' },
            { text: 'npm test', code: true },
            { text: ' and ' },
            { text: 'now', em: true, strong: true },
          ],
        },
        expected: 'run `npm test` and ***now***',
      },
      {
        name: 'a string with two lines: the second is indented, so it cannot pose as structure',
        component: { type: 'text', content: 'line one\nline two', tone: 'muted' },
        expected: 'line one\n  line two',
      },
    ],
    code: [
      {
        name: 'a fenced block with language and title',
        component: {
          type: 'code',
          title: 'a.ts',
          language: 'ts',
          text: 'const a = 1;\nconst b = 2;',
        },
        expected: 'a.ts\n```ts\nconst a = 1;\nconst b = 2;\n```',
      },
      {
        name: 'the fence is longer than any backticks in the code',
        component: { type: 'code', text: 'x ```y``` z' },
        expected: '````\nx ```y``` z\n````',
      },
      {
        name: 'code kept as an attachment',
        component: { type: 'code', text: { attachment: FILE } },
        expected: `[text in attachment:${FILE}]`,
      },
    ],
    list: [
      {
        name: 'unordered',
        component: {
          type: 'list',
          items: [
            { type: 'text', content: 'one' },
            { type: 'text', content: 'two' },
          ],
        },
        expected: '- one\n- two',
      },
      {
        name: 'ordered, a multi-line item continues under its marker',
        component: {
          type: 'list',
          ordered: true,
          items: [
            { type: 'text', content: 'first' },
            {
              type: 'stack',
              children: [
                { type: 'text', content: 'a' },
                { type: 'text', content: 'b' },
              ],
            },
          ],
        },
        expected: '1. first\n2. a\n   b',
      },
    ],
    table: [
      {
        name: 'caption, header, rule and aligned rows',
        component: {
          type: 'table',
          caption: 'Results',
          columns: [
            { key: 'name', label: 'Name' },
            { key: 'ms', label: 'Time', align: 'end' },
          ],
          rows: [
            { id: 'r1', cells: { name: 'alpha', ms: 5 } },
            { id: 'r2', cells: { name: 'beta', ms: 120 } },
          ],
        },
        expected: 'Results\nName  | Time\n------+-----\nalpha |    5\nbeta  |  120',
      },
      {
        name: 'at most 20 rows, then a count of the rest',
        component: { type: 'table', columns: [{ key: 'n', label: 'N' }], rows: manyRows },
        expected:
          'N\n--\n1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n11\n12\n13\n14\n15\n16\n17\n18\n19\n20\n(2 more rows)',
      },
      {
        name: 'no rows: the empty text',
        component: {
          type: 'table',
          columns: [{ key: 'n', label: 'N' }],
          rows: [],
          empty: 'Nothing yet',
        },
        expected: 'Nothing yet',
      },
      {
        name: 'no rows and no empty text',
        component: { type: 'table', columns: [{ key: 'n', label: 'N' }], rows: [] },
        expected: '(no rows)',
      },
    ],
    kv: [
      {
        name: 'inline, progress and link values',
        component: {
          type: 'kv',
          items: [
            { label: 'Version', value: '1.2.0' },
            { label: 'Status', value: { type: 'progress', value: 1, state: 'done' } },
            {
              label: 'Docs',
              value: { type: 'link', to: { url: 'https://example.com' }, label: 'Open' },
            },
          ],
        },
        expected:
          'Version: 1.2.0\nStatus: [########] 100% (done)\nDocs: Open <https://example.com>',
      },
    ],
    progress: [
      {
        name: 'a fraction with a label',
        component: { type: 'progress', value: 0.5, label: 'tests', state: 'running' },
        expected: '[####----] 50% tests (running)',
      },
      {
        name: 'done of total rounds down',
        component: { type: 'progress', value: { done: 1, total: 3 }, state: 'paused' },
        expected: '[##------] 33% (paused)',
      },
      {
        name: 'indeterminate has no percent',
        component: { type: 'progress', label: 'Installing', state: 'running' },
        expected: '[????????] Installing (running)',
      },
      {
        name: 'binary floating point does not lose a percent',
        component: { type: 'progress', value: 0.29, state: 'running' },
        expected: '[##------] 29% (running)',
      },
      {
        name: 'almost done is not shown as done',
        component: { type: 'progress', value: 0.99, state: 'failed' },
        expected: '[#######-] 99% (failed)',
      },
    ],
    link: [
      {
        name: 'a url with a label',
        component: { type: 'link', to: { url: 'https://example.com/a' }, label: 'Docs' },
        expected: 'Docs <https://example.com/a>',
      },
      {
        name: 'a mailto without a label',
        component: { type: 'link', to: { url: 'mailto:a@example.com' } },
        expected: '<mailto:a@example.com>',
      },
      {
        name: 'a node',
        component: { type: 'link', to: { node: 'a1' }, label: 'Agent' },
        expected: 'Agent <node:a1>',
      },
      {
        name: 'a view',
        component: { type: 'link', to: { view: 'panel' } },
        expected: '<view:panel>',
      },
      {
        name: 'an attachment',
        component: { type: 'link', to: { attachment: FILE }, label: 'Log' },
        expected: `Log <attachment:${FILE}>`,
      },
    ],
    image: [
      {
        name: 'its alt text',
        component: { type: 'image', attachment: FILE, alt: 'A chart of build times' },
        expected: '[image: A chart of build times]',
      },
    ],
    log: [
      {
        name: 'a title and inline run lines',
        component: {
          type: 'log',
          title: 'Output',
          lines: [{ text: [{ text: 'one' }] }, { text: [{ text: 'two', tone: 'danger' }] }],
        },
        expected: 'Output\none\ntwo',
      },
      {
        name: 'bound to a source',
        component: { type: 'log', title: 'Build', source: { kind: 'node-output', node: 'c3' } },
        expected: 'Build\n(live log: c3)',
      },
    ],
  };
}
