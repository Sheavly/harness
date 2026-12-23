import type { AuthoredMedia } from '../authoring/authoring.types.js';
import type { MediaProps } from './builders.types.js';
import { actionRefOf } from './children.utils.js';

/**
 * A live picture bound to a frame stream (`source: { kind: 'frames', stream }`), which forwards
 * input to the action named in `input.action` (a name alone is `{ name }`). The extension opts
 * in with `ui.proposed: ["media"]` and declares the stream in `ui.streams`; a UI that does not
 * draw media shows `alt` and the poster instead. `alt` is required and `id` is at most 56
 * characters.
 */
export function media(props: MediaProps): AuthoredMedia {
  const { input, ...rest } = props;

  return {
    ...rest,
    type: 'media',
    ...(input && { input: { ...input, action: actionRefOf(input.action) } }),
  };
}
