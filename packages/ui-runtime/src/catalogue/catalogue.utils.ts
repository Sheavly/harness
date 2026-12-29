import {
  CORE_COMPONENT_TYPES,
  EXTENDED_COMPONENT_TYPES,
} from '@sheavly/protocol/view/component.constants';
import { OPTIONAL_SURFACES } from './catalogue.constants.js';
import type { Catalogue, OptionalSurface, UiCapabilities } from './catalogue.types.js';

/**
 * A UI's catalogue, frozen. A catalogue that omits a core component does not compile; a
 * JavaScript caller, which the compiler does not see, gets a `TypeError` naming what is missing,
 * so the same mistake fails at the same place. Only the catalogue's own enumerable keys are kept,
 * so a renderer that is inherited (a prototype, a class instance) counts as missing, and an
 * extended key that holds anything but an own function is refused, naming the key only.
 */
export function defineCatalogue<Out>(catalogue: Catalogue<Out>): Catalogue<Out> {
  const own = { ...catalogue };
  const missing = CORE_COMPONENT_TYPES.filter((type) => !hasRenderer({ catalogue: own, type }));

  if (missing.length > 0) {
    throw new TypeError(`a catalogue renders every core component; missing: ${missing.join(', ')}`);
  }

  const refused = EXTENDED_COMPONENT_TYPES.filter(
    (type) => catalogue[type] !== undefined && !hasRenderer({ catalogue: own, type }),
  );

  if (refused.length > 0) {
    throw new TypeError(`a catalogue's renderer is an own function; not: ${refused.join(', ')}`);
  }

  return Object.freeze(own);
}

/** Whether `type` is an own key of `catalogue` holding a function, which an inherited key is not. */
export function hasRenderer(params: { catalogue: object; type: string }): boolean {
  const { catalogue, type } = params;

  return (
    Object.hasOwn(catalogue, type) &&
    typeof (catalogue as Record<string, unknown>)[type] === 'function'
  );
}

/**
 * What a catalogue announces it can draw: the extended components it registers, in the
 * protocol's order, and the optional surfaces the UI says it has (a surface is the UI's layout,
 * not something a component table can tell). Never hand-written, so a UI cannot claim a component
 * it has no renderer for.
 */
export function capabilitiesOf<Out>(params: {
  catalogue: Catalogue<Out>;
  surfaces?: readonly OptionalSurface[];
}): UiCapabilities {
  const { catalogue, surfaces = [] } = params;

  return {
    components: EXTENDED_COMPONENT_TYPES.filter((type) => hasRenderer({ catalogue, type })),
    surfaces: OPTIONAL_SURFACES.filter((surface) => surfaces.includes(surface)),
  };
}
