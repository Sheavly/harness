import type {
  Fixture,
  FixtureExpectation,
  FixtureInput,
} from '../conformance/conformance.types.js';
import type {
  ExtendedComponentType,
  OptionalSurface,
  WidthClass,
} from '../catalogue/catalogue.types.js';
import type { ViewFeedEvent } from '../runtime/runtime.types.js';
import { entryEvent, putEntry } from './view-entries.fake.js';

type FixtureParams = {
  name: string;
  covers: string[];
  expect: FixtureExpectation;
  surfaces?: OptionalSurface[];
  /** The extended components the UI announces for this fixture, if it has a renderer for them. */
  components?: ExtendedComponentType[];
  widthClass?: WidthClass;
};

/** A fixture with only the fields it has: no `undefined`, so it is the same JSON it is in code. */
function fixtureOf(params: FixtureParams & { input: FixtureInput }): Fixture {
  const { name, covers, expect, input, surfaces, components, widthClass } = params;

  return {
    name,
    covers,
    ...(surfaces && { capabilities: { surfaces, ...(components && { components }) } }),
    ...(!surfaces && components && { capabilities: { surfaces: [], components } }),
    ...(widthClass && { widthClass }),
    input,
    expect,
  };
}

/** A fixture whose UI is fed these events of the views channel. */
export function feedFixture(params: FixtureParams & { events: ViewFeedEvent[] }): Fixture {
  return fixtureOf({ ...params, input: { kind: 'feed', events: params.events } });
}

/** A fixture whose UI draws one wire component through `resolve`. */
export function treeFixture(params: FixtureParams & { root: unknown }): Fixture {
  return fixtureOf({ ...params, input: { kind: 'tree', root: params.root } });
}

/** A fixture that puts `root` as the one view of the transcript. */
export function putFixture(params: FixtureParams & { root: unknown }): Fixture {
  return feedFixture({ ...params, events: [entryEvent(putEntry({ root: params.root }))] });
}

/** A text component with an id, for a patch to address. */
export function textWithId(params: { id: string; content: string }) {
  return { type: 'text', id: params.id, content: params.content };
}

/** A stack with the id `root`, for a patch to append to. */
export function rootStack(children: unknown[]) {
  return { type: 'stack', id: 'root', children };
}
