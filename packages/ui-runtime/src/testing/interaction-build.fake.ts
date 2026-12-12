import { actionInvocationSchema } from '@sheavly/protocol/view/view.validator';
import type { PortCall } from '../action/action.types.js';
import type { Fixture, InteractionStep } from '../conformance/conformance.types.js';
import { entryEvent, putEntry } from './view-entries.fake.js';

type InteractionFixtureParams = {
  name: string;
  covers: string[];
  owner?: string;
  root: unknown;
  steps: InteractionStep[];
  text?: string[];
};

/** A fixture whose one view is `root`, and the steps a user takes in it. */
export function interactionFixture(params: InteractionFixtureParams): Fixture {
  const { name, covers, owner = 'build', root, steps, text = [] } = params;

  return {
    name,
    covers,
    input: { kind: 'interaction', events: [entryEvent(putEntry({ owner, root }))], steps },
    expect: { text },
  };
}

export const stack = (...children: object[]) => ({ type: 'stack', id: 'root', children });
export const action = (name: string, payload?: object) => ({ name, ...(payload && { payload }) });
export const button = (id: string, ref: object) => ({
  type: 'button',
  id,
  label: id,
  action: ref,
});
export const form = (id: string, fields: object[], submit: object) => ({
  type: 'form',
  id,
  fields,
  submit: { label: 'Send', action: submit },
});
export const options = ['a', 'b', 'c'].map((value) => ({ value, label: value.toUpperCase() }));

/** The call an extension's action receives for a component of the fixture's view `main`. */
export function reaches(params: {
  action: string;
  component: string;
  extension?: string;
  more?: object;
}): PortCall {
  const { action: name, component, extension = 'build', more } = params;

  return {
    by: 'extension',
    extension,
    action: name,
    body: actionInvocationSchema.parse({ view: 'main', component, ...more }),
  };
}

export const click = (component: string) => ({ do: 'click', component }) as const;
export const submit = (component: string) => ({ do: 'submit', component }) as const;
export const fill = (component: string, field: string, value: unknown) =>
  ({ do: 'fill', component, field, value }) as const;
