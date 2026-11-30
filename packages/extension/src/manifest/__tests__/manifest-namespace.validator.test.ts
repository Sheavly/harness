import { RESERVED_EXTENSION_NAMES } from '@sheavly/protocol/node/node.constants';
import { describe, expect, it } from 'vitest';
import { extensionManifestSchema } from '../manifest.validator.js';

/** Each problem of `input` as `<path>: <message>`; empty when it is a valid manifest. */
function found(input: unknown): string[] {
  const result = extensionManifestSchema.safeParse(input);

  if (result.success) return [];

  return result.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`);
}

describe('work kind names and the extension namespace', () => {
  it('accepts an exact kind and a wildcard inside the extension’s own namespace', () => {
    expect(found({ name: 'lint', workKinds: ['lint.check', 'lint.deep.*', 'lint.*'] })).toEqual([]);
  });

  it.each(['other.check', 'check', 'lint', 'linting.check'])(
    'refuses the work kind %j, which is not <extension>.<name>',
    (kind) => {
      expect(found({ name: 'lint', workKinds: [kind] })).toEqual([
        `workKinds.0: "${kind}" must start with "lint."`,
      ]);
    },
  );

  it('reports each offending entry at its own index and leaves the others', () => {
    expect(found({ name: 'lint', workKinds: ['lint.a', 'other.b', 'lint.c', 'c'] })).toEqual([
      'workKinds.1: "other.b" must start with "lint."',
      'workKinds.3: "c" must start with "lint."',
    ]);
  });

  it.each(['other.*', '*.check', 'lin*', 'lint*', 'linting.*'])(
    'refuses the wildcard %j, whose prefix is outside the namespace',
    (kind) => {
      expect(found({ name: 'lint', workKinds: [kind] })).toContain(
        `workKinds.0: "${kind}" must start with "lint."`,
      );
    },
  );

  it('keeps the rule on where a * may stand', () => {
    expect(found({ name: 'lint', workKinds: ['lint.a*b'] })).toEqual([
      'workKinds.0: "lint.a*b": a "*" is only allowed once, as the last character',
    ]);
  });
});

/** The first words of every problem of the work kind `kind` under `lint`, which is all the shape message must hold. */
function shapeProblems(kind: string): string[] {
  return found({ name: 'lint', workKinds: [kind] }).map((message) =>
    message.slice(0, 'workKinds.0: a work kind is named <extension>.<name>'.length),
  );
}

const SHAPE_MESSAGE = 'workKinds.0: a work kind is named <extension>.<name>';

describe('work kind shape: a work kind becomes a node kind', () => {
  it.each(['lint.check', 'lint.deep-check', 'lint.a1', 'lint.*', 'lint.deep.*', 'lint.a-b.c-d.*'])(
    'accepts %j',
    (kind) => {
      expect(found({ name: 'lint', workKinds: [kind] })).toEqual([]);
    },
  );

  it.each([
    'lint.',
    'lint..x',
    'lint.A B',
    'lint.Check',
    'lint.a b',
    'lint.\u0000x',
    'lint.a\nb',
    'lint.x_y',
    'lint.x.y',
    'lint.deep.check',
    'lint.-x',
    'lint.x-',
  ])('refuses the work kind %j by its shape', (kind) => {
    expect(shapeProblems(kind)).toEqual([SHAPE_MESSAGE]);
  });

  it.each(['lint..*', 'lint.A.*', 'lint.a b.*', 'lint.\u0000.*', 'lint.a-.*', 'lint.a\n.*'])(
    'refuses the wildcard %j, whose prefix is not a prefix of a kind',
    (kind) => {
      expect(shapeProblems(kind)).toEqual([SHAPE_MESSAGE]);
    },
  );

  it('refuses a name past the length cap, without echoing it', () => {
    const messages = found({ name: 'lint', workKinds: [`lint.${'a'.repeat(600)}`] });

    expect(messages).not.toEqual([]);
    expect(messages.join('')).not.toContain('a'.repeat(100));
  });

  it('does not echo the entry in the shape message', () => {
    const [message] = found({ name: 'lint', workKinds: ['lint.\u001b[31mx'] });

    expect(message).not.toContain('\u001b');
    expect(message).not.toContain('lint.');
  });

  it.each([
    '\u0000.check',
    'oth\u001b[31mer.check',
    'a\nb.*',
    // A bidi override, a zero-width space and the Unicode line and paragraph separators.
    'a\u202Eb.check',
    'a\u200Bb.check',
    'a\u2028b.check',
    'a\u2029b.check',
    `${'x'.repeat(100)}.check`,
  ])('echoes a namespace refusal of %j without a control character, and capped', (kind) => {
    const [message] = found({ name: 'lint', workKinds: [kind] });

    expect(message).toMatch(/must start with "lint\."$/u);
    expect(message).not.toMatch(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u);
    expect(message?.length).toBeLessThan(120);
  });

  it('does not echo a control character of a misplaced * or a repeat', () => {
    const messages = found({ name: 'lint', workKinds: ['lint.\u0007*x', 'lint.a', 'lint.a'] });

    expect(messages).toHaveLength(2);
    expect(messages.join('')).not.toMatch(/\p{Cc}/u);
  });
});

describe('reserved extension names', () => {
  it.each(RESERVED_EXTENSION_NAMES)('refuses %s as an extension name, and says why', (name) => {
    expect(found({ name })).toEqual([
      expect.stringMatching(/^name: a name of .* belongs to the harness's own node kinds/u),
    ]);
  });

  it.each(['agents', 'my-agent', 'commands', 'tree-view', 'usage-stats'])(
    'accepts %s, which only contains a reserved name',
    (name) => {
      expect(found({ name })).toEqual([]);
    },
  );
});
