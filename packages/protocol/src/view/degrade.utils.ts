import { MEDIA_DEGRADED_NOTE } from './media.constants.js';
import type { MediaComponent } from './media.types.js';
import type { ViewComponent, ViewComponentOf } from './view.types.js';
import { componentIdSchema } from './view.validator.js';

/** The poster of a media component as an image, with the derived id `<id>-poster`; none without one. */
function posterOf(media: MediaComponent): ViewComponent[] {
  const { id, alt, poster } = media;

  if (poster === undefined) return [];

  return [
    {
      type: 'image',
      ...(id !== undefined && { id: componentIdSchema.parse(`${id}-poster`) }),
      alt,
      attachment: poster,
    },
  ];
}

/**
 * The normative degradation of `media` (spec §4.4), what a UI that does not announce it draws: a
 * section titled by the alt, holding the poster (when the extension gave one) and a muted note
 * that the live view is not here. The section keeps the media's `id` and carries no `alt` of its
 * own: the alt is already the title, and an `alt` on a component overrides its canonical text.
 * Nothing it produces is interactive, so there is no invocation to dispatch as the original. It is
 * pure and its result is core, so a degradation chain ends here.
 */
export function degrade(media: MediaComponent): ViewComponentOf<'section'> {
  const { id, alt } = media;

  return {
    type: 'section',
    ...(id !== undefined && { id }),
    title: alt,
    children: [...posterOf(media), { type: 'text', content: MEDIA_DEGRADED_NOTE, tone: 'muted' }],
  };
}
