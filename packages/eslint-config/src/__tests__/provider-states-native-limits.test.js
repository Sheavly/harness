import { describe, expect, it } from 'vitest';
import { typescriptRuleTester } from '../testing/rule-tester.fake.js';
import { ruleIsErrorOn } from '../testing/coding-rule.fake.js';
import { harnessPlugin } from '../plugin.js';

const RULE = 'provider-states-native-limits';
const tester = typescriptRuleTester({ ecmaVersion: 'latest', sourceType: 'module' });

tester.run(RULE, harnessPlugin.rules[RULE], {
  valid: [
    // An adapter that states its limit, or states that it has none.
    'const p = { native: TYPES, nativeLimits: { maxImageSide: 8000 }, async *stream() {} };',
    'const p = { native: TYPES, nativeLimits: undefined, async *stream() {} };',
    // A wrapper that passes it on, live.
    `const p = {
      stream: (request) => provider.stream(request),
      get native() { return provider.native; },
      get nativeLimits() { return provider.nativeLimits; },
    };`,
    `class Scope {
      stream = (request) => provider.stream(request);
      get native() { return provider.native; }
      get nativeLimits() { return provider.nativeLimits; }
    }`,
    // A spread may carry it, whatever else the literal states.
    'const p = { ...provider, native: [], stream: provider.stream };',
    'const p = { ...provider, native: [], nativeLimits: undefined, stream: provider.stream };',
    // Shorthand properties count as members.
    'const p = { stream, native, nativeLimits };',
    // A private or static member belongs to the class, not to a provider it makes.
    'class Reader { #native = []; static stream() {} }',
    // Not a provider: no `stream`, or no `native`.
    'const model = { native: [], contextWindow: 1 };',
    'const feed = { stream() {}, contextWindow: 1 };',
    'class Reader { stream() {} get window() { return 1; } }',
  ],
  invalid: [
    {
      code: 'const p = { native: TYPES, async *stream() {} };',
      errors: [{ messageId: 'missing' }],
    },
    {
      code: `const p = {
        stream: (request) => provider.stream(request),
        get contextWindow() { return provider.contextWindow; },
        get native() { return provider.native; },
      };`,
      errors: [{ messageId: 'missing' }],
    },
    {
      code: `class Scope {
        stream = (request) => provider.stream(request);
        get native() { return provider.native; }
      }`,
      errors: [{ messageId: 'missing' }],
    },
    {
      code: "const p = { 'native': [], 'stream'() {} };",
      errors: [{ messageId: 'missing' }],
    },
    {
      code: 'class Switch { stream(request) {} get native() { return []; } }',
      errors: [{ messageId: 'missing' }],
    },
    {
      code: 'const p = { stream, native };',
      errors: [{ messageId: 'missing' }],
    },
    // A private `#nativeLimits` is not the member a caller reads.
    {
      code: 'class Scope { #nativeLimits = undefined; stream() {} get native() { return []; } }',
      errors: [{ messageId: 'missing' }],
    },
    // A class that inherits `nativeLimits` still states it: nothing here can see the parent.
    {
      code: 'class Wrapped extends Base { stream() {} get native() { return []; } }',
      errors: [{ messageId: 'missing' }],
    },
  ],
});

const EXEMPT_FILES = [
  'src/__tests__/x.test.ts',
  'src/testing/provider.fake.ts',
  'packages/testing/src/provider/scripted-provider.fake.ts',
];

tester.run(`${RULE} (tests and fakes)`, harnessPlugin.rules[RULE], {
  valid: EXEMPT_FILES.map((filename) => ({
    code: 'const p = { native: [], async *stream() {} };',
    filename,
  })),
  invalid: [
    {
      code: 'const p = { native: [], async *stream() {} };',
      filename: 'src/switch/switch.service.ts',
      errors: [{ messageId: 'missing' }],
    },
  ],
});

const on = (params) => ruleIsErrorOn({ rule: `harness/${RULE}`, ...params });

// Pinned by workspace and path: a moved file or a widened override changes these answers.
describe('provider-states-native-limits', () => {
  it('is on for the source of the packages and apps that build or wrap providers', async () => {
    expect(await on({ folder: 'packages/providers', file: 'src/switch/switch.service.ts' })).toBe(
      true,
    );
    expect(await on({ folder: 'packages/host', file: 'src/host/host.helper.ts' })).toBe(true);
    expect(await on({ folder: 'apps/backend', file: 'src/usage/priced-provider.helper.ts' })).toBe(
      true,
    );
  });

  it('is off in tests and fakes, which build the provider a case needs', async () => {
    expect(await on({ folder: 'packages/providers', file: 'src/switch/__tests__/x.test.ts' })).toBe(
      false,
    );
    expect(await on({ folder: 'packages/loop', file: 'src/testing/attachments.fake.ts' })).toBe(
      false,
    );
  });
});
