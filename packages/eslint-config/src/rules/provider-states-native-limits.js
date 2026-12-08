// A `Provider` that states which media types it takes (`native`) also states what its API refuses
// of them (`nativeLimits`): an adapter says its own, and a wrapper around a provider passes the
// wrapped one's on, or the loop never sees the limit of the model in use and an image the API
// refuses stays in the conversation, which then fails on every turn. The constraint cannot be
// left to the type, since `nativeLimits` is optional.
//
// Syntactic: an object literal or a class that defines both `stream` and `native` (a method,
// a property or a getter) and not `nativeLimits`. An object literal with a spread element is not
// checked, since the spread may carry it. An adapter with no limit to state writes
// `nativeLimits: undefined`, so the choice is visible. Not covered: a provider built another way
// (a function that returns a copy, `Object.create`), and a member under a computed key.
// Exempt, by path: tests and fakes (`__tests__/`, any `testing/` folder, `*.test.*`, `*.fake.ts`),
// which build the provider a case needs.

import { isTestOrFake } from '../test-paths.utils.js';
import { relativePath } from './relative-path.utils.js';

const MESSAGE =
  'A provider that defines `native` must also define `nativeLimits`. An adapter states the limits of its API (`nativeLimits: { maxImageSide: ... }`, or `nativeLimits: undefined` when it has none); a wrapper passes the wrapped provider’s on (`get nativeLimits() { return provider.nativeLimits; }`), live, like `native`. Without it the loop cannot tell that an image is past what the model in use takes. See "Attachments" in `packages/core/docs/providers.md`.';

const FAKE = /\.fake\.ts$/;

/** The name a member gives, or `null` when it is computed and not a literal. */
function memberName(member) {
  const { key, computed } = member;

  if (!key) return null;

  if (key.type === 'Literal') return String(key.value);

  return computed ? null : key.name;
}

/** True if `names` hold `stream` and `native` but not `nativeLimits`. */
function missesLimits(names) {
  return names.has('stream') && names.has('native') && !names.has('nativeLimits');
}

export const providerStatesNativeLimits = {
  meta: { type: 'problem', schema: [], messages: { missing: MESSAGE } },
  create(context) {
    const file = relativePath(context);

    if (isTestOrFake(file) || FAKE.test(file)) return {};

    return {
      ObjectExpression(node) {
        if (node.properties.some((property) => property.type === 'SpreadElement')) return;

        const names = new Set(node.properties.map(memberName));

        if (missesLimits(names)) context.report({ node, messageId: 'missing' });
      },
      ClassBody(node) {
        const names = new Set(node.body.map(memberName));

        if (missesLimits(names)) context.report({ node, messageId: 'missing' });
      },
    };
  },
};
