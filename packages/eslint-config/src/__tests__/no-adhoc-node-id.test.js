import { describe, expect, it } from 'vitest';
import { typescriptRuleTester } from '../testing/rule-tester.fake.js';
import { ruleIsErrorOn } from '../testing/coding-rule.fake.js';
import { harnessPlugin } from '../plugin.js';

const RULE = 'no-adhoc-node-id';
const tester = typescriptRuleTester({ ecmaVersion: 'latest', sourceType: 'module' });

tester.run(RULE, harnessPlugin.rules[RULE], {
  valid: [
    // A name that was given: parsed as it is.
    'const node = nodeIdSchema.parse(params.channel);',
    'const parsed = nodeIdSchema.safeParse(nodeId);',
    'const node = nodeIdSchema.parse(body.node as string);',
    'const node = nodeIdSchema.parse(body.node!);',
    'const node = nodeIdSchema.parse(params?.channel as string);',
    // A call that returns a value that was given, not one that makes text.
    "const node = nodeIdSchema.parse(searchParams.get('node'));",
    'const node = nodeIdSchema.parse(JSON.parse(text).id);',
    'const node = nodeIdSchema.parse(raw.trim());',
    // An id the protocol's helper made.
    'const id = nodeIdSchema.parse(nodeIdTextFor({ kind, counter }));',
    // Another schema, whatever it is given.
    'const session = sessionIdSchema.parse(randomUUID());',
    'const id = otherSchema.parse(`a${counter}`);',
    // Not a call of the schema.
    'const text = `a${counter}`;',
  ],
  invalid: [
    { code: 'const id = nodeIdSchema.parse(randomUUID());', errors: [{ messageId: 'built' }] },
    { code: "const id = nodeIdSchema.parse('a1');", errors: [{ messageId: 'built' }] },
    { code: 'const id = nodeIdSchema.parse(`a${counter}`);', errors: [{ messageId: 'built' }] },
    { code: "const id = nodeIdSchema.safeParse('c' + counter);", errors: [{ messageId: 'built' }] },
    { code: 'const id = nodeIdSchema.parse(String(counter));', errors: [{ messageId: 'built' }] },
    {
      code: 'const id = nodeIdSchema.parse(crypto.randomUUID());',
      errors: [{ messageId: 'built' }],
    },
    {
      code: 'const id = nodeIdSchema.parse(counter.toString());',
      errors: [{ messageId: 'built' }],
    },
    {
      code: "const id = nodeIdSchema.parse(['a', counter].join(''));",
      errors: [{ messageId: 'built' }],
    },
    // A cast does not hide what is built.
    { code: "const id = nodeIdSchema.parse('a1' as string);", errors: [{ messageId: 'built' }] },
    {
      code: 'const id = nodeIdSchema.parse(`a${counter}` as string);',
      errors: [{ messageId: 'built' }],
    },
    // Neither do the other wrappers, nor two of them.
    { code: 'const id = nodeIdSchema.parse(`a${counter}`!);', errors: [{ messageId: 'built' }] },
    {
      code: "const id = nodeIdSchema.parse('a1' satisfies string);",
      errors: [{ messageId: 'built' }],
    },
    {
      code: 'const id = nodeIdSchema.parse(counter?.toString());',
      errors: [{ messageId: 'built' }],
    },
    {
      code: "const id = nodeIdSchema.parse('a1' as unknown as string);",
      errors: [{ messageId: 'built' }],
    },
    // Any form of the schema's parse.
    {
      code: 'const id = await nodeIdSchema.parseAsync(randomUUID());',
      errors: [{ messageId: 'built' }],
    },
    { code: "const id = nodeIdSchema.safeParseAsync('c1');", errors: [{ messageId: 'built' }] },
  ],
});

// A fake or a test chooses a node's id to set a case up, wherever its `testing/` folder is.
const EXEMPT_FILES = [
  'src/nodes/__tests__/node-ids.test.ts',
  'src/testing/world.fake.ts',
  'src/chat/testing/feed-items.fake.ts',
  // `packages/testing` has fakes with no `testing/` folder below its `src/`.
  'src/store/memory-nodes.fake.ts',
];

tester.run(`${RULE} (tests and fakes)`, harnessPlugin.rules[RULE], {
  valid: EXEMPT_FILES.map((filename) => ({
    code: "const id = nodeIdSchema.parse('agent-1');",
    filename,
  })),
  invalid: [
    {
      code: "const id = nodeIdSchema.parse('agent-1');",
      filename: 'src/nodes/node-ids.service.ts',
      errors: [{ messageId: 'built' }],
    },
  ],
});

const on = (params) => ruleIsErrorOn({ rule: `harness/${RULE}`, ...params });

// Pinned by workspace and path: a moved file or a widened override changes these answers.
describe('no-adhoc-node-id', () => {
  it('is on for the source of a package and of an app', async () => {
    expect(await on({ folder: 'packages/runtime', file: 'src/nodes/node-ids.service.ts' })).toBe(
      true,
    );
    expect(await on({ folder: 'packages/host', file: 'src/subscriptions/x.helper.ts' })).toBe(true);
    expect(await on({ folder: 'apps/terminal', file: 'src/follow/follow-args.utils.ts' })).toBe(
      true,
    );
  });

  it('is off in tests, which choose a node’s id to set a case up', async () => {
    expect(await on({ folder: 'packages/runtime', file: 'src/nodes/__tests__/x.test.ts' })).toBe(
      false,
    );
  });

  it('is off in a fake, which builds a world of nodes for tests', async () => {
    expect(await on({ folder: 'packages/runtime', file: 'src/testing/x.fake.ts' })).toBe(false);
  });
});
