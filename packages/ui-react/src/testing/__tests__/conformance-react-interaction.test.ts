import { createElement, Fragment, useContext, useEffect, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { viewText } from '@sheavly/protocol/view/view-text.utils';
import type { ComponentId } from '@sheavly/protocol/view/view.types';
import { defineCatalogue } from '@sheavly/ui-runtime/catalogue/catalogue.utils';
import type { Fixture, Mounted } from '@sheavly/ui-runtime/conformance/conformance.types';
import { interactionFixtures } from '@sheavly/ui-runtime/testing/conformance-interaction.fake';
import {
  interactionConformanceResults,
  runInteractionConformance,
} from '@sheavly/ui-runtime/testing/conformance-interaction-run.fake';
import { action, button, stack } from '@sheavly/ui-runtime/testing/interaction-build.fake';
import { putEntry, entryEvent } from '@sheavly/ui-runtime/testing/view-entries.fake';
import { useAction } from '../../action/action.helper.js';
import { useLocal } from '../../local/local.helper.js';
import { useViewRef } from '../../view-ref/view-ref.helper.js';
import { mountReact, mountReactWith } from '../conformance-react.fake.js';
import { drawnStateOf } from '../drawn-state.fake.js';
import { GestureHandlesContext } from '../gesture-handles.fake.js';
import { minimalReactCatalogue } from '../minimal-react-catalogue.fake.js';

// The React binding performs every gesture through useAction and useLocal and passes every interaction fixture.
runInteractionConformance({ name: 'React (minimal catalogue)', mount: mountReact });

// StrictMode renders and mounts everything twice: nothing is sent twice, nothing is left over.
runInteractionConformance({
  name: 'React (minimal catalogue, StrictMode)',
  mount: mountReactWith({ catalogue: minimalReactCatalogue(), strict: true }),
});

/**
 * A component that takes the hooks' handles and hands them to the mount, as a catalogue entry
 * does, but can be made to fail the way an adapter may: `dropsFill` says a fill worked and keeps
 * nothing, and `showsState: false` draws nothing of what its action is doing.
 */
function Hooked(props: { id: ComponentId; dropsFill?: boolean; showsState: boolean }): ReactNode {
  const handles = useContext(GestureHandlesContext);
  const view = useViewRef('Hooked');
  const { id, dropsFill = false, showsState } = props;
  const action = useAction({ id });
  const local = useLocal({ id });

  useEffect(
    () =>
      handles?.register({
        view,
        id,
        gestures: {
          action,
          local: dropsFill ? { ...local, fill: () => ({ ok: true }) } : local,
        },
      }),
    [handles, view, id, action, local, dropsFill],
  );

  return showsState ? drawnStateOf({ id, state: action.state }) : null;
}

/** The minimal catalogue with its interactive leaves drawn by `Hooked`, the way `options` say. */
function hookedCatalogue(options: { dropsFill?: boolean; showsState: boolean }) {
  const hooked = ({ component }: { component: { id?: ComponentId } }): ReactNode =>
    component.id === undefined ? null : createElement(Hooked, { id: component.id, ...options });
  const drawn = ({ component }: { component: Parameters<typeof viewText>[0] }) =>
    createElement(Fragment, null, hooked({ component }), viewText(component));

  return defineCatalogue<ReactNode>({
    ...minimalReactCatalogue(),
    button: drawn,
    form: drawn,
    choice: drawn,
    table: drawn,
  });
}

/** The names of the fixtures a React mount fails, in the order the suite runs them. */
async function failing(mount: (fixture: Fixture) => Mounted): Promise<string[]> {
  const results = await interactionConformanceResults({ mount });

  return results.flatMap(({ name, problems }) => (problems.length > 0 ? [name] : []));
}

/** The fixtures with a step that has a gesture of this kind, or that says what the component shows. */
function namesWhere(wanted: (step: { gesture: string; shows: boolean }) => boolean): string[] {
  return interactionFixtures()
    .filter(({ input }) =>
      input.kind === 'interaction'
        ? input.steps.some((step) =>
            wanted({
              gesture: step.do.do,
              shows:
                step.expect.error !== undefined ||
                Object.keys(step.expect.fieldErrors ?? {}).length > 0,
            }),
          )
        : false,
    )
    .map(({ name }) => name);
}

describe('the React binding and what it leaves behind', () => {
  it('holds no subscription on the runtime once a fixture is unmounted, with or without StrictMode', async () => {
    for (const strict of [false, true]) {
      const leaks: string[] = [];
      const mount = (fixture: Fixture): Mounted => {
        let active = () => -1;
        const mounted = mountReactWith({
          catalogue: minimalReactCatalogue(),
          strict,
          observe: (spied) => {
            active = spied.active;
          },
        })(fixture);

        return {
          ...mounted,
          unmount: () => {
            const during = active();

            mounted.unmount();

            // A fixture with an interactive component subscribed while it was mounted.
            if (during <= 0 || active() !== 0) leaks.push(fixture.name);
          },
        };
      };

      expect(await failing(mount)).toEqual([]);
      expect(leaks).toEqual([]);
    }
  });

  it('refuses to guess which component a step means when two views each hold one with its id', async () => {
    const view = (key: string, position: number) =>
      entryEvent(
        putEntry({
          key,
          order: position * 10,
          position,
          root: stack(button('go', action('save'))),
        }),
      );
    const fixture: Fixture = {
      name: 'two-views-one-id',
      covers: [],
      input: { kind: 'interaction', events: [view('a', 1), view('b', 2)], steps: [] },
      expect: { text: [] },
    };
    const mounted = mountReact(fixture);

    try {
      await expect(mounted.interact?.({ step: { do: 'click', component: 'go' } })).rejects.toThrow(
        'in more than one view',
      );
      expect(mounted.sent?.()).toEqual([]);
    } finally {
      mounted.unmount();
    }
  });
});

describe('the interaction suite can fail for a React UI', () => {
  it('fails every fixture that needs a component for a catalogue whose components do not use the hooks', async () => {
    const base = minimalReactCatalogue();
    const inert = defineCatalogue<ReactNode>({
      ...base,
      button: ({ component }) => viewText(component),
      form: ({ component }) => viewText(component),
      choice: ({ component }) => viewText(component),
      table: ({ component }) => viewText(component),
    });
    const names = await failing(mountReactWith({ catalogue: inert }));

    expect(names).toEqual(
      expect.arrayContaining(['interaction/fill-and-submit', 'interaction/choose']),
    );
    expect(names.length).toBeGreaterThan(0);
  });

  it('fails the fixtures that type into a form, and only those, for a form that drops what is typed', async () => {
    const names = await failing(
      mountReactWith({ catalogue: hookedCatalogue({ dropsFill: true, showsState: true }) }),
    );
    const typing = namesWhere(({ gesture }) => gesture === 'fill');

    expect(names).toContain('interaction/fill-and-submit');
    expect(names.every((name) => typing.includes(name))).toBe(true);
  });

  it('passes for components that take the hooks and draw what their action is doing', async () => {
    expect(
      await failing(mountReactWith({ catalogue: hookedCatalogue({ showsState: true }) })),
    ).toEqual([]);
  });

  it('fails exactly the fixtures that expect an error or a field message for components that take the hooks and draw none', async () => {
    const names = await failing(
      mountReactWith({ catalogue: hookedCatalogue({ showsState: false }) }),
    );
    const showing = namesWhere(({ shows }) => shows);

    expect(showing.length).toBeGreaterThan(0);
    expect(names).toEqual(showing);
  });
});
