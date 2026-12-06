import { safeLabel } from '@sheavly/protocol/view/view-text-safe.utils';
import type { ResolvedView } from '../runtime/runtime.types.js';
import {
  ATTRIBUTION_MARK,
  EXTENSION_OWNER_PREFIX,
  HARNESS_OWNER_NAME,
  TITLE_SEPARATOR,
} from './attribution.constants.js';
import type { Attribution } from './attribution.types.js';

/**
 * What every UI shows beside a view so its owner is plain (spec §8.3): the owner's name and the
 * view's title run through the same text rule the text UI applies (`safeLabel`), so an extension's
 * title cannot carry an escape, a bidi override or a second line, nor pass as the harness's own.
 * The one definition the text UI and every binding's frame use.
 */
export function attributionOf(view: Pick<ResolvedView, 'owner' | 'title'>): Attribution {
  const { ownerKind, owner } = shownOwnerOf(view.owner);
  const title = cleanTitle(view.title);

  if (title === undefined) return { ownerKind, owner, label: `${ATTRIBUTION_MARK} ${owner}` };

  return {
    ownerKind,
    owner,
    title,
    label: `${ATTRIBUTION_MARK} ${owner}${TITLE_SEPARATOR}${title}`,
  };
}

/** The name shown for an owner; an extension named like the harness is prefixed so the two labels differ. */
function shownOwnerOf(owner: ResolvedView['owner']): Pick<Attribution, 'ownerKind' | 'owner'> {
  if (owner.by === 'harness') return { ownerKind: 'harness', owner: HARNESS_OWNER_NAME };

  const name =
    owner.extension === HARNESS_OWNER_NAME
      ? `${EXTENSION_OWNER_PREFIX}${owner.extension}`
      : owner.extension;

  return { ownerKind: 'extension', owner: name };
}

/** A title made safe; absent when it is not text or nothing of it is left (never throws: the input may be hostile). */
function cleanTitle(title: unknown): string | undefined {
  if (typeof title !== 'string') return undefined;

  const clean = safeLabel(title).trim();

  return clean === '' ? undefined : clean;
}
