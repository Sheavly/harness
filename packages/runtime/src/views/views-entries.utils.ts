import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { jsonBytes } from '@sheavly/protocol/extension/extension.utils';
import { VIEWS_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';
import { CATALOGUE_VERSION } from '@sheavly/protocol/view/catalogue.constants';
import type { ViewHeader, ViewRemovalReason } from '@sheavly/protocol/views/views.types';
import { sequenceCursor } from '../nodes/node-channel-entries.utils.js';
import type { ChannelStamp } from '../nodes/stored-channel.types.js';
import type { ViewsEntryBody } from './views.types.js';

/** The first entry of the channel: the catalogue version the views after it are written with. */
export function openedBody(): ViewsEntryBody {
  return { type: 'opened', catalogue: CATALOGUE_VERSION };
}

/** A view as it now is, whole. */
export function putBody(params: {
  header: ViewHeader;
  rev: number;
  root: unknown;
}): ViewsEntryBody {
  const { header, rev, root } = params;

  return { type: 'view_put', ...header, rev, root };
}

/** A change to a view, by component id. */
export function patchBody(params: {
  header: ViewHeader;
  rev: number;
  ops: readonly unknown[];
}): ViewsEntryBody {
  const { header, rev, ops } = params;

  return { type: 'view_patch', owner: header.owner, key: header.key, rev, ops };
}

/** A view left the channel. */
export function removedBody(params: {
  header: ViewHeader;
  reason: ViewRemovalReason;
}): ViewsEntryBody {
  const { header, reason } = params;

  return { type: 'view_removed', owner: header.owner, key: header.key, reason };
}

/** The entry with `body`, numbered and timed by `stamp`. */
export function stampedEntry(params: { stamp: ChannelStamp; body: ViewsEntryBody }): ChannelEntry {
  const { stamp, body } = params;

  return {
    ...body,
    channel: VIEWS_CHANNEL_NAME,
    cursor: sequenceCursor(stamp.position),
    at: stamp.at,
  };
}

/**
 * What an entry counts against its owner's budget: its serialized bytes without the place, time
 * and order the channel gives it, so the writer that is about to write it and a reader of the
 * stored channel count the same number.
 */
export function entryCost(entry: ViewsEntryBody): number {
  return jsonBytes({
    ...entry,
    channel: undefined,
    cursor: undefined,
    at: undefined,
    order: undefined,
  });
}
