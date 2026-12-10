import type { ViewRecord } from '@sheavly/protocol/views/views.types';

/** What a view is, by owner and key, as one string a map can hold. */
export function identityOf(view: Pick<ViewRecord, 'owner' | 'key'>): string {
  const { owner, key } = view;

  return JSON.stringify([owner.by, owner.by === 'extension' ? owner.extension : '', key]);
}

/**
 * Where a view's first put stands, as one string a map can hold: its entry's cursor and the view's
 * identity. The cursor alone is not enough, a damaged file can repeat one for two views.
 */
export function placeOf(entry: Pick<ViewRecord, 'owner' | 'key'> & { cursor: string }): string {
  return JSON.stringify([entry.cursor, identityOf(entry)]);
}
