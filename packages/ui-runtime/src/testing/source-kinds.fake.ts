import { sourceRefSchema } from '@sheavly/protocol/view/view.validator';
import type { Fixture } from '../conformance/conformance.types.js';

/**
 * The kinds of source a view can bind to, read from the wire schema's union and never listed by
 * hand: a kind added to `sourceRefSchema` is a kind here the moment it exists.
 */
export function sourceKinds(): string[] {
  return sourceRefSchema.options.map((option) => option.shape.kind.value);
}

/**
 * What is missing for `kinds` to be followed: a kind the runtime has no handler for (`hasHandler`
 * says whether it opens one), and a kind no `live` fixture covers (a fixture that names `source/<kind>`
 * in `covers` and gives a source of that kind). One line for each, naming the kind; empty when every
 * kind has both.
 *
 * It checks presence, not correctness: that a handler opens something and a fixture exists is
 * shown here, that the handler is right and the fixture exercises it is the suites' and review's.
 */
export function sourceKindProblems(params: {
  kinds: readonly string[];
  hasHandler: (kind: string) => boolean;
  fixtures: readonly Fixture[];
}): string[] {
  const { kinds, hasHandler, fixtures } = params;

  return kinds.flatMap((kind) => [
    ...(hasHandler(kind) ? [] : [`${kind} is a source kind the runtime has no handler for`]),
    ...(hasFixture({ kind, fixtures })
      ? []
      : [`${kind} is a source kind that no live conformance fixture covers`]),
  ]);
}

function hasFixture(params: { kind: string; fixtures: readonly Fixture[] }): boolean {
  return params.fixtures.some(
    ({ covers, input }) =>
      covers.includes(`source/${params.kind}`) &&
      input.kind === 'live' &&
      input.sources.some((source) => source.kind === params.kind),
  );
}
