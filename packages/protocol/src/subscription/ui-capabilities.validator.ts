import { z } from 'zod';
import { EXTENDED_COMPONENT_TYPES } from '../view/component.constants.js';
import { VIEW_SURFACES } from '../views/views.constants.js';
import { MAX_UI_COMPONENTS, UI_INPUTS, UI_SOURCES } from './subscription.constants.js';

/** At most `max` of `item`, none twice, so a set of capabilities has one way to be written. */
function uniqueArray<T extends z.ZodType>(params: { item: T; max: number }) {
  return z
    .array(params.item)
    .max(params.max)
    .refine((values) => new Set<unknown>(values).size === values.length, {
      error: 'an entry is named once',
    });
}

/**
 * A surface a UI may leave out and say so: the views surfaces besides `transcript`, which every
 * UI draws, and `prompt`, the surface of a request for an answer (not a view).
 */
const optionalSurfaceSchema = z.union([
  z.enum(VIEW_SURFACES).exclude(['transcript']),
  z.literal('prompt'),
]);

/**
 * What one UI that follows a conversation's views says it can draw and take, sent as `ui` on a
 * subscribe request. Every field is required and an unknown one is refused, so the host never
 * guesses what a missing field meant. `components` are the extended ones it draws natively
 * (the core ones are implied) and `surfaces` the optional ones (`transcript` is implied). The
 * runtime's own `UiCapabilities` (`@sheavly/ui-runtime`) is the part of this a catalogue derives,
 * its components and surfaces; the app supplies the rest (the catalogue's version, the sources it
 * follows and the input it takes).
 */
export const attachedUiCapabilitiesSchema = z.strictObject({
  catalogue: z.strictObject({ major: z.literal(1), minor: z.int().nonnegative() }),
  components: uniqueArray({ item: z.enum(EXTENDED_COMPONENT_TYPES), max: MAX_UI_COMPONENTS }),
  surfaces: uniqueArray({ item: optionalSurfaceSchema, max: VIEW_SURFACES.length }),
  sources: uniqueArray({ item: z.enum(UI_SOURCES), max: UI_SOURCES.length }),
  input: uniqueArray({ item: z.enum(UI_INPUTS), max: UI_INPUTS.length }),
});
