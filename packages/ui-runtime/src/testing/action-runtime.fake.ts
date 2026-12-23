import { componentIdSchema } from '@sheavly/protocol/view/view.validator';
import { createUiRuntime } from '../runtime/runtime.helper.js';
import { fakeActionPort } from './action-port.fake.js';
import type { FakeAnswer } from './action-port.types.js';
import { entryEvent, putEntry, viewRefOf } from './view-entries.fake.js';
import { fakeViewFeed } from './view-feed.fake.js';

/**
 * A runtime on a hand-driven feed that holds one view (`main` of `owner`, `build` unless said, or
 * the harness) and sends its actions through a fake port: what a test of dispatching starts from.
 * `withPort: false` wires no port. `at(id)` names a component of the view, and `put` publishes the
 * next revision of it.
 */
export function startActionRuntime(params: {
  root: unknown;
  owner?: string;
  answer?: FakeAnswer;
  withPort?: boolean;
}) {
  const { root, owner = 'build', answer, withPort = true } = params;
  const driver = fakeViewFeed();
  const port = fakeActionPort(answer ? { answer } : {});
  const runtime = createUiRuntime({
    feed: driver.feed,
    capabilities: { components: [], surfaces: [] },
    ...(withPort && { actions: port.port }),
  });
  const view = viewRefOf(owner);
  let rev = 1;

  driver.emit(entryEvent(putEntry({ root, owner })));

  return {
    ...driver,
    runtime,
    port,
    view,
    at: (id: string) => ({ view, id: componentIdSchema.parse(id) }),
    put: (next: unknown) => {
      rev += 1;
      driver.emit(entryEvent(putEntry({ root: next, owner, rev })));
    },
  };
}
