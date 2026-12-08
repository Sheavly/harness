import { mediaTypeSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { DefinitionError } from '../errors/definition.errors.js';
import { ATTACHMENT_TYPE_NAME_PATTERN } from './attachment.constants.js';

/** A contribution that owns media types: an attachment type, or an attachment fitter. */
type OwnsMediaTypes = { name: string; mediaTypes: readonly string[] };

/** Why `name` is not a contribution name (`<owner>.<name>`, lowercase), or `undefined` when it is. */
function nameProblem(name: string): string | undefined {
  return ATTACHMENT_TYPE_NAME_PATTERN.test(name)
    ? undefined
    : 'its name must be <owner>.<name>, lowercase letters, digits and hyphens';
}

/** Why `mediaType` cannot be taken by another contribution, or `undefined` when it can. */
function mediaTypeProblem(params: {
  mediaType: string;
  taken: OwnsMediaTypes | undefined;
}): string | undefined {
  const { mediaType, taken } = params;

  if (taken) return `${mediaType} is already taken by ${taken.name}`;

  return mediaTypeSchema.safeParse(mediaType).success
    ? undefined
    : `${mediaType} is not a media type (lowercase type/subtype)`;
}

/**
 * The contributions by the media types they own, for the attachment types and the attachment
 * fitters of a run. A media type is owned by one contribution and a name is used once, so nothing
 * shadows anything.
 *
 * @throws DefinitionError, naming the contribution, for a malformed or repeated name, one that
 * owns no media type, a malformed media type, or a media type two contributions claim.
 */
export function indexByMediaType<T extends OwnsMediaTypes>(params: {
  items: readonly T[];
  definition: 'attachment type' | 'attachment fitter';
}): Map<string, T> {
  const { items, definition } = params;
  const kind = definition.replace('attachment ', '');
  const index = new Map<string, T>();
  const names = new Set<string>();

  for (const item of items) {
    const problem = names.has(item.name)
      ? `another ${kind} has the same name`
      : (nameProblem(item.name) ??
        (item.mediaTypes.length === 0 ? 'it takes no media types' : undefined));

    if (problem) throw new DefinitionError({ definition, defined: item.name, problem });

    names.add(item.name);

    for (const mediaType of item.mediaTypes) {
      const taken = mediaTypeProblem({ mediaType, taken: index.get(mediaType) });

      if (taken) throw new DefinitionError({ definition, defined: item.name, problem: taken });

      index.set(mediaType, item);
    }
  }

  return index;
}
