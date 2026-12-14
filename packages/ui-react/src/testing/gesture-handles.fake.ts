import {
  createContext,
  createElement,
  Fragment,
  useContext,
  useEffect,
  type ReactNode,
} from 'react';
import type { ComponentId } from '@sheavly/protocol/view/view.types';
import { componentIdSchema } from '@sheavly/protocol/view/view.validator';
import { slotKey } from '@sheavly/ui-runtime/runtime/runtime-slot-key.utils';
import { useAction } from '../action/action.helper.js';
import { useLocal } from '../local/local.helper.js';
import type { ReactCatalogueComponent } from '../react-catalogue/react-catalogue.types.js';
import { useViewRef } from '../view-ref/view-ref.helper.js';
import { drawnStateOf } from './drawn-state.fake.js';
import type { GestureHandles, Gestures } from './gesture-handles.types.js';

/** A fresh, empty set of handles for one mount. */
export function createGestureHandles(): GestureHandles {
  const held = new Map<string, { id: string; gestures: Gestures }>();

  return {
    register: ({ view, id, gestures }) => {
      const key = slotKey({ view, id });

      held.set(key, { id, gestures });

      // A later registration of the same component is not undone by an earlier one's cleanup.
      return () => {
        if (held.get(key)?.gestures === gestures) held.delete(key);
      };
    },
    of: ({ id, view }) => {
      if (view) return held.get(slotKey({ view, id: componentIdSchema.parse(id) }))?.gestures;

      const named = [...held.values()].filter((entry) => entry.id === id);

      if (named.length > 1) {
        throw new Error(`the component ${id} is in more than one view: name the view`);
      }

      return named[0]?.gestures;
    },
  };
}

/** Where a mount puts its handles; absent anywhere else, so the same catalogue draws outside a frame. */
export const GestureHandlesContext = createContext<GestureHandles | undefined>(undefined);

/**
 * Takes the hooks of a component, hands them to the mount under the view the frame gave it, and
 * draws what its action is doing (`drawnStateOf`), which is what the mount reads back.
 */
function Registrar(props: { id: ComponentId; handles: GestureHandles }): ReactNode {
  const { id, handles } = props;
  const view = useViewRef('Registrar');
  const action = useAction({ id });
  const local = useLocal({ id });

  useEffect(
    () => handles.register({ view, id, gestures: { action, local } }),
    [handles, view, id, action, local],
  );

  return drawnStateOf({ id, state: action.state });
}

/**
 * `Base`, and when a mount gave handles and the component has an id, the hooks of that component
 * registered with the mount, with what its action is doing drawn beside it. The registrar is a
 * component of its own, so a catalogue drawn with no mount (and so outside a frame) never calls a
 * hook that needs one.
 */
export function withGestures<Component extends { id?: ComponentId }>(
  Base: ReactCatalogueComponent<Component>,
): ReactCatalogueComponent<Component> {
  return function Gestured(props): ReactNode {
    const handles = useContext(GestureHandlesContext);
    const { id } = props.component;
    const drawn = createElement(Base, props);

    if (handles === undefined || id === undefined) return drawn;

    return createElement(Fragment, null, createElement(Registrar, { id, handles }), drawn);
  };
}
