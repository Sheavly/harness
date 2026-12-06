import { cursorNumber } from '@sheavly/protocol/channel/channel.utils';
import { sequenceCursorSchema } from '@sheavly/protocol/channel/cursor.validator';
import { jsonBytes } from '@sheavly/protocol/extension/extension.utils';
import { UNKNOWN_COMPONENT_CODE } from '@sheavly/protocol/view/component.constants';
import { isRecord } from '@sheavly/protocol/view/view-bounds.utils';
import { MAX_VIEWS_PER_CONVERSATION } from '@sheavly/protocol/views/views.constants';
import { sameView } from '@sheavly/protocol/views/views.utils';
import type { ViewRecord } from '@sheavly/protocol/views/views.types';
import {
  viewRecordSchema,
  viewsChannelEntrySchema,
} from '@sheavly/protocol/views/views-channel.validator';
import type { FeedIntake } from './runtime.types.js';
import { MAX_FEED_VALUE_BYTES } from './runtime.constants.js';

/** A value of the feed, within the size the schemas may look at. A cycle or a very deep value has no size. */
function isReadable(value: unknown): boolean {
  return jsonBytes(value) <= MAX_FEED_VALUE_BYTES;
}

/**
 * Whether the schema refused a value for nothing but a component this version does not know where
 * only a core one fits (the protocol's code, which its schemas report as the issue message): where
 * a container holds components, such a component is kept. A value that is also malformed in any
 * other way is invalid, not unknown.
 */
function holdsUnknownComponent(issues: readonly { message: string }[]): boolean {
  return issues.length > 0 && issues.every(({ message }) => message === UNKNOWN_COMPONENT_CODE);
}

/**
 * The valid views of a snapshot's list, each checked on its own so one bad view does not cost the
 * rest, and each view once (the first wins, as a snapshot has each view once). `leftOut` counts
 * what was not kept for any other reason than a component this version does not know where only
 * a core one fits, which `unknownComponentViews` counts; neither is ever described.
 */
function validRecords(views: readonly unknown[]): {
  views: ViewRecord[];
  leftOut: number;
  unknownComponentViews: number;
} {
  const kept: ViewRecord[] = [];
  let unknownComponentViews = 0;

  for (const candidate of views.slice(0, MAX_VIEWS_PER_CONVERSATION)) {
    // The size is checked first, so a hostile view never reaches the recursive schemas.
    const parsed = isReadable(candidate) ? viewRecordSchema.safeParse(candidate) : undefined;

    if (parsed?.success && !kept.some(sameView(parsed.data))) kept.push(parsed.data);

    if (parsed && !parsed.success && holdsUnknownComponent(parsed.error.issues)) {
      unknownComponentViews += 1;
    }
  }

  return {
    views: kept,
    leftOut: views.length - kept.length - unknownComponentViews,
    unknownComponentViews,
  };
}

/** The position a snapshot covers up to, or `undefined` when it does not say one a cursor can. */
function coveredBy(snapshot: Record<string, unknown>): number | undefined {
  const parsed = sequenceCursorSchema.safeParse(snapshot.cursor);

  return parsed.success ? cursorNumber(parsed.data) : undefined;
}

/**
 * What a feed event is, against the views channel's own schemas (which bound a view's size, depth
 * and count before any recursive parse). It never throws on a JSON value, however deep or large,
 * and says nothing about why a value was refused: it is `invalid`, counted by the caller.
 */
export function readFeedEvent(event: unknown): FeedIntake {
  if (!isRecord(event)) return { kind: 'invalid' };

  if (event.type === 'snapshot') {
    const { snapshot } = event;

    return isRecord(snapshot) && Array.isArray(snapshot.views)
      ? {
          kind: 'snapshot',
          ...validRecords(snapshot.views as unknown[]),
          covers: coveredBy(snapshot),
        }
      : { kind: 'invalid' };
  }

  if (event.type !== 'entry') return { kind: 'invalid' };

  // Read once: a getter could answer small for the size check and large for the parse.
  const { entry } = event;

  if (!isReadable(entry)) return { kind: 'invalid' };

  const parsed = viewsChannelEntrySchema.safeParse(entry);

  if (parsed.success) {
    return { kind: 'entry', entry: parsed.data, position: cursorNumber(parsed.data.cursor) };
  }

  return holdsUnknownComponent(parsed.error.issues)
    ? { kind: 'unknown_component' }
    : { kind: 'invalid' };
}
