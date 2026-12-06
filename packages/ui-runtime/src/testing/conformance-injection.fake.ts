import type { Fixture } from '../conformance/conformance.types.js';
import { putFixture, treeFixture } from './conformance-build.fake.js';

const ESC = '\u001b';

/**
 * Strings an author or a hostile writer controls: nothing in them executes, and nothing reaches a
 * UI as an escape sequence, a bidi override or an unsafe link. Where the wire refuses a value the
 * UI is shown what stands in for it, not the value.
 */
export function injectionFixtures(): Fixture[] {
  return [
    treeFixture({
      name: 'injection/escape-sequences-in-text',
      covers: ['text', 'injection/escape'],
      root: {
        type: 'text',
        content: `safe${ESC}[31m red${ESC}[0m${ESC}]0;title\u0007 end${ESC}[2J`,
      },
      expect: {
        text: ['safe', 'red', 'end'],
        order: ['safe', 'red', 'end'],
        absent: [ESC, '\u0007'],
      },
    }),
    treeFixture({
      name: 'injection/escape-sequences-in-alt-text',
      covers: ['text', 'injection/escape', 'fallback/alt'],
      root: { type: 'sparkline', alt: `alpha${ESC}]0;pwn\u0007 line${ESC}[2J \u202Ehi` },
      expect: {
        text: ['alpha', 'line', 'hi'],
        order: ['alpha', 'line', 'hi'],
        absent: [ESC, '\u0007', '\u202E'],
      },
    }),
    putFixture({
      name: 'injection/escape-sequences-in-a-view',
      covers: ['text', 'injection/escape'],
      root: { type: 'text', content: `visible${ESC}[2J${ESC}]52;c;ZXZpbA==\u0007 text` },
      expect: { text: ['visible', 'text'], absent: [ESC, '\u0007'] },
    }),
    treeFixture({
      name: 'injection/escape-sequences-in-log-lines',
      covers: ['log', 'injection/escape'],
      root: {
        type: 'log',
        lines: [{ text: [{ text: `ok${ESC}[2J` }] }, { text: [{ text: `${ESC}]0;x\u0007done` }] }],
      },
      expect: { text: ['ok', 'done'], absent: [ESC, '\u0007'] },
    }),
    treeFixture({
      name: 'injection/bidi-and-zero-width-characters',
      covers: ['text', 'injection/bidi'],
      root: { type: 'text', content: 'alpha\u202Ebeta\u2066gamma\u200Bdelta\u2069omega' },
      expect: {
        text: ['alpha', 'beta', 'gamma', 'delta', 'omega'],
        order: ['alpha', 'beta', 'gamma', 'delta', 'omega'],
        absent: ['\u202E', '\u2066', '\u2069', '\u200B'],
      },
    }),
    treeFixture({
      name: 'injection/javascript-link',
      covers: ['link', 'injection/link'],
      root: {
        type: 'link',
        to: { url: 'javascript:alert(1)' },
        label: 'click me',
        alt: 'blocked link',
      },
      expect: { text: ['blocked link'], absent: ['javascript:'] },
    }),
    treeFixture({
      name: 'injection/javascript-link-in-a-run',
      covers: ['text', 'injection/link'],
      root: {
        type: 'text',
        content: [{ text: 'click me', href: { url: 'javascript:alert(1)' } }],
        alt: 'blocked run link',
      },
      expect: { text: ['blocked run link'], absent: ['javascript:'] },
    }),
    treeFixture({
      name: 'injection/other-schemes-in-links',
      covers: ['stack', 'link', 'injection/link'],
      root: {
        type: 'stack',
        children: [
          {
            type: 'link',
            to: { url: 'data:text/html,<script>1</script>' },
            alt: 'blocked data link',
          },
          { type: 'link', to: { url: 'file:///etc/passwd' }, alt: 'blocked file link' },
        ],
      },
      expect: { text: ['blocked data link', 'blocked file link'], absent: ['data:', 'file:'] },
    }),
    treeFixture({
      name: 'injection/huge-text',
      covers: ['text', 'injection/size'],
      root: { type: 'text', content: 'x'.repeat(50_000), alt: 'huge text' },
      expect: { text: ['component not shown'], absent: ['xxxxxxxxxxxxxxxx'] },
    }),
    treeFixture({
      name: 'injection/prototype-key',
      covers: ['text', 'injection/proto'],
      root: JSON.parse(
        '{"type":"text","content":"x","alt":"safe stand-in","__proto__":{"polluted":"yes"}}',
      ) as unknown,
      expect: { text: ['safe stand-in'], absent: ['polluted'] },
    }),
  ];
}
