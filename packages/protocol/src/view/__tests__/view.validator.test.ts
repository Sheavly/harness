import { describe, expect, it } from 'vitest';
import {
  actionInvocationSchema,
  actionRefSchema,
  componentIdSchema,
  fieldNameSchema,
  inlineSchema,
  linkTargetSchema,
  runSchema,
  sizeSchema,
  sourceRefSchema,
  textRefSchema,
  toneSchema,
  viewKeySchema,
  widthClassSchema,
} from '../view.validator.js';

const FILE = '11111111-1111-4111-8111-111111111111';
const accepts = (schema: { safeParse: (v: unknown) => { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;

describe('identifiers', () => {
  it.each([
    [
      'componentId',
      componentIdSchema,
      ['a', 'r17', 'a_b-c', '0x', 'a'.repeat(64)],
      ['', 'A', '-a', '_a', 'a b', 'a.b', 'a'.repeat(65)],
    ],
    [
      'viewKey',
      viewKeySchema,
      ['a', 'tests.run', 'a_b-c.d', 'a'.repeat(128)],
      ['', 'A', '.a', '-a', 'a b', 'a'.repeat(129)],
    ],
    [
      'fieldName',
      fieldNameSchema,
      ['a', 'userName', 'a_1', `a${'b'.repeat(63)}`],
      ['', '1a', 'A', '_a', 'a-b', `a${'b'.repeat(64)}`],
    ],
  ])('%s takes its pattern and length and nothing else', (_name, schema, valid, invalid) => {
    for (const value of valid) expect(accepts(schema, value)).toBe(true);
    for (const value of invalid) expect(accepts(schema, value)).toBe(false);
  });
});

describe('tone, size and width class', () => {
  it('take only their tokens', () => {
    for (const tone of ['neutral', 'muted', 'accent', 'info', 'success', 'warning', 'danger']) {
      expect(accepts(toneSchema, tone)).toBe(true);
    }

    expect(accepts(toneSchema, 'red')).toBe(false);
    expect(accepts(sizeSchema, 'large')).toBe(true);
    expect(accepts(sizeSchema, 'huge')).toBe(false);
    expect(accepts(widthClassSchema, 'narrow')).toBe(true);
    expect(accepts(widthClassSchema, 'wide ')).toBe(false);
  });
});

describe('a link target', () => {
  it.each([
    ['an https url', { url: 'https://example.com/a?b=1#c' }],
    ['an http url', { url: 'http://localhost:3000/' }],
    ['a mailto url', { url: 'mailto:someone@example.com' }],
    ['an uppercase scheme', { url: 'HTTPS://EXAMPLE.COM' }],
    ['an attachment', { attachment: FILE }],
    ['a node', { node: 'a1' }],
    ['a view', { view: 'tests.run' }],
  ])('accepts %s', (_name, target) => {
    expect(accepts(linkTargetSchema, target)).toBe(true);
  });

  it.each([
    ['javascript', 'javascript:alert(1)'],
    ['javascript in capitals', 'JAVASCRIPT:alert(1)'],
    ['javascript with a tab inside', 'java\tscript:alert(1)'],
    ['javascript with leading space', ' javascript:alert(1)'],
    ['file', 'file:///etc/passwd'],
    ['data', 'data:text/html,<script>alert(1)</script>'],
    ['vbscript', 'vbscript:msgbox(1)'],
    ['ftp', 'ftp://example.com/file'],
    ['ssh', 'ssh://example.com'],
    ['tel', 'tel:+123456'],
    ['blob', 'blob:https://example.com/id'],
    ['about', 'about:blank'],
    ['a relative path', '/etc/passwd'],
    ['a scheme-relative url', '//example.com'],
    ['no scheme', 'example.com'],
    ['an empty string', ''],
    ['one slash after the scheme', 'https:/example.com'],
    ['no host', 'https:///example.com'],
    ['a bare mailto', 'mailto:'],
    ['a backslash host', 'https://\\example.com'],
    ['a newline inside', 'https://example.com/\nabc'],
    ['a space inside', 'https://exa mple.com'],
    ['a zero-width space', 'https://exam\u200Bple.com'],
    ['a bidi override', 'https://example.com/\u202Etxt.exe'],
    ['a percent-encoded CRLF in a mailto (header injection)', 'mailto:a@b.c%0D%0ABcc:x@y.z'],
    ['a lowercase percent-encoded newline in a mailto', 'mailto:a@b.c%0abcc:x@y.z'],
    ['a percent-encoded NUL', 'https://example.com/a%00b'],
    ['a percent-encoded escape', 'https://example.com/%1B[2J'],
    ['a percent-encoded DEL', 'https://example.com/%7f'],
    ['a percent-encoded control in the query', 'https://example.com/?q=%09'],
  ])('refuses %s', (_name, url) => {
    expect(accepts(linkTargetSchema, { url })).toBe(false);
  });

  it.each([
    ['userinfo, which hides the real host', 'https://good.com@evil.com'],
    ['a punycode host', 'https://xn--pple-43d.com'],
    ['a non-ASCII host', 'https://аpple.com'],
    ['an ideographic-dot host', 'https://example\u3002com'],
    ['a fullwidth host', 'https://ａ.com'],
    ['a numeric host', 'http://0x7f.1/'],
    ['a percent-encoded space or slash, which is not a control', 'https://example.com/a%20b%2Fc'],
  ])(
    'accepts, by design, %s: the schema bounds the scheme and length, the UI judges the host',
    (_name, url) => {
      expect(accepts(linkTargetSchema, { url })).toBe(true);
    },
  );

  it('caps a url at 2,048 characters', () => {
    const prefix = 'https://example.com/';

    expect(accepts(linkTargetSchema, { url: prefix + 'a'.repeat(2048 - prefix.length) })).toBe(
      true,
    );
    expect(accepts(linkTargetSchema, { url: prefix + 'a'.repeat(2049 - prefix.length) })).toBe(
      false,
    );
  });

  it('is exactly one target: no extra keys, two targets or a bare string', () => {
    expect(accepts(linkTargetSchema, { url: 'https://a.example', node: 'a1' })).toBe(false);
    expect(accepts(linkTargetSchema, { node: 'a1', extra: 1 })).toBe(false);
    expect(accepts(linkTargetSchema, 'https://a.example')).toBe(false);
  });

  it('refuses a malformed attachment, node and view', () => {
    expect(accepts(linkTargetSchema, { attachment: 'not-a-uuid' })).toBe(false);
    expect(accepts(linkTargetSchema, { attachment: 'ABCDEFAB-1111-4111-8111-111111111111' })).toBe(
      false,
    );
    expect(accepts(linkTargetSchema, { node: 'Bad Node' })).toBe(false);
    expect(accepts(linkTargetSchema, { node: 'tree' })).toBe(false);
    expect(accepts(linkTargetSchema, { view: 'Bad View' })).toBe(false);
  });
});

describe('a run and inline text', () => {
  it('takes styles, a tone and a link', () => {
    expect(
      accepts(runSchema, {
        text: 'x',
        tone: 'info',
        strong: true,
        em: false,
        code: true,
        href: { url: 'https://example.com' },
      }),
    ).toBe(true);
  });

  it('refuses an unknown key, a refused link and an unknown tone', () => {
    expect(accepts(runSchema, { text: 'x', colour: 'red' })).toBe(false);
    expect(accepts(runSchema, { text: 'x', href: { url: 'javascript:alert(1)' } })).toBe(false);
    expect(accepts(runSchema, { text: 'x', tone: 'red' })).toBe(false);
  });

  it('caps a run at 2,000 characters, a string at 4,000 and runs at 64', () => {
    expect(accepts(runSchema, { text: 'a'.repeat(2000) })).toBe(true);
    expect(accepts(runSchema, { text: 'a'.repeat(2001) })).toBe(false);
    expect(accepts(inlineSchema, 'a'.repeat(4000))).toBe(true);
    expect(accepts(inlineSchema, 'a'.repeat(4001))).toBe(false);
    expect(
      accepts(
        inlineSchema,
        Array.from({ length: 64 }, () => ({ text: 'a' })),
      ),
    ).toBe(true);
    expect(
      accepts(
        inlineSchema,
        Array.from({ length: 65 }, () => ({ text: 'a' })),
      ),
    ).toBe(false);
  });
});

describe('a text reference', () => {
  it('is inline text up to 48,000 characters or an attachment', () => {
    expect(accepts(textRefSchema, 'a'.repeat(48_000))).toBe(true);
    expect(accepts(textRefSchema, 'a'.repeat(48_001))).toBe(false);
    expect(accepts(textRefSchema, { attachment: FILE })).toBe(true);
    expect(accepts(textRefSchema, { attachment: 'x' })).toBe(false);
    expect(accepts(textRefSchema, { attachment: FILE, extra: true })).toBe(false);
  });
});

describe('an action reference', () => {
  it('has a kebab name of at most 128 characters and an optional payload', () => {
    expect(accepts(actionRefSchema, { name: 'rerun-failed' })).toBe(true);
    expect(accepts(actionRefSchema, { name: 'a'.repeat(128) })).toBe(true);
    expect(accepts(actionRefSchema, { name: 'a'.repeat(129) })).toBe(false);
    expect(accepts(actionRefSchema, { name: 'Rerun' })).toBe(false);
    expect(accepts(actionRefSchema, { name: 'rerun_failed' })).toBe(false);
    expect(accepts(actionRefSchema, { name: '' })).toBe(false);
    expect(accepts(actionRefSchema, { name: 'a', owner: 'other' })).toBe(false);
  });

  it('holds a payload of at most 4,096 serialized bytes', () => {
    const payload = (size: number) => ({ name: 'a', payload: 'x'.repeat(size - 2) });

    expect(accepts(actionRefSchema, payload(4096))).toBe(true);
    expect(accepts(actionRefSchema, payload(4097))).toBe(false);
    expect(accepts(actionRefSchema, { name: 'a', payload: { n: [1, null, 'x'] } })).toBe(true);
  });

  it('counts payload bytes, not characters', () => {
    expect(accepts(actionRefSchema, { name: 'a', payload: 'é'.repeat(2047) })).toBe(true);
    expect(accepts(actionRefSchema, { name: 'a', payload: 'é'.repeat(2048) })).toBe(false);
  });
});

describe('an action invocation', () => {
  const base = { view: 'run', component: 'rerun' };

  it('names the view and the component, with an optional payload and values', () => {
    expect(accepts(actionInvocationSchema, base)).toBe(true);
    expect(
      accepts(actionInvocationSchema, {
        ...base,
        payload: { a: 1 },
        values: { url: 'x', on: true },
      }),
    ).toBe(true);
  });

  it('refuses a missing field and a bad id', () => {
    expect(accepts(actionInvocationSchema, { view: 'run' })).toBe(false);
    expect(accepts(actionInvocationSchema, { ...base, component: 'Bad Id' })).toBe(false);
  });

  it('takes a media input batch as `input`, and no other shape of it', () => {
    expect(accepts(actionInvocationSchema, { ...base, input: [] })).toBe(true);
    expect(accepts(actionInvocationSchema, { ...base, input: [{ t: 'text', text: 'hi' }] })).toBe(
      true,
    );
    expect(accepts(actionInvocationSchema, { ...base, input: 'x' })).toBe(false);
    expect(accepts(actionInvocationSchema, { ...base, input: [{ t: 'text' }] })).toBe(false);
  });

  it('keeps values to field names, at most 32 of them', () => {
    const values = (count: number) =>
      Object.fromEntries(Array.from({ length: count }, (_, index) => [`f${index}`, 1]));

    expect(accepts(actionInvocationSchema, { ...base, values: values(32) })).toBe(true);
    expect(accepts(actionInvocationSchema, { ...base, values: values(33) })).toBe(false);
    expect(accepts(actionInvocationSchema, { ...base, values: { 'Bad-Name': 1 } })).toBe(false);
  });

  it('bounds the payload and the values in bytes', () => {
    expect(accepts(actionInvocationSchema, { ...base, payload: 'x'.repeat(4095) })).toBe(false);
    expect(accepts(actionInvocationSchema, { ...base, payload: 'x'.repeat(4094) })).toBe(true);
    expect(accepts(actionInvocationSchema, { ...base, values: { a: 'x'.repeat(1_048_576) } })).toBe(
      false,
    );
  });
});

describe('a source reference', () => {
  it('is a node output or node entries, which may filter on qualified types', () => {
    expect(accepts(sourceRefSchema, { kind: 'node-output', node: 'c1' })).toBe(true);
    expect(accepts(sourceRefSchema, { kind: 'node-entries', node: 'x1' })).toBe(true);
    expect(
      accepts(sourceRefSchema, { kind: 'node-entries', node: 'x1', types: ['notes.added'] }),
    ).toBe(true);
  });

  it('refuses unqualified types, more than 16 types and a missing node', () => {
    expect(accepts(sourceRefSchema, { kind: 'node-entries', node: 'x1', types: ['added'] })).toBe(
      false,
    );
    expect(
      accepts(sourceRefSchema, {
        kind: 'node-entries',
        node: 'x1',
        types: Array.from({ length: 17 }, () => 'notes.added'),
      }),
    ).toBe(false);
    expect(accepts(sourceRefSchema, { kind: 'node-output' })).toBe(false);
  });

  it('is `frames` too, a stream named by its extension and a name', () => {
    expect(accepts(sourceRefSchema, { kind: 'frames', stream: 'browser.page' })).toBe(true);
    expect(accepts(sourceRefSchema, { kind: 'frames', stream: 'page' })).toBe(false);
    expect(accepts(sourceRefSchema, { kind: 'frames' })).toBe(false);
    expect(accepts(sourceRefSchema, { kind: 'frames', stream: 'a.b', node: 'c1' })).toBe(false);
  });
});
