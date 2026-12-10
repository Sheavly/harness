import { VIEWS_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';
import { PlannedViews } from './planned-views.service.js';
import { isViewsEntry } from './replay-entry.utils.js';
import type { ChannelFile, ReplayEntry, ReplayOptions } from './replay.types.js';
import type { ViewsDrawer } from './replay-views.types.js';
import { SteppedViews } from './stepped-views.service.js';
import { ViewsPlanner } from './views-planner.service.js';

/** Reads the views channel once, to what each view ends as and where it first sits. */
async function planFrom(entries: AsyncIterable<ReplayEntry>): Promise<PlannedViews> {
  const planner = new ViewsPlanner();

  for await (const entry of entries) {
    // Leaving the loop closes the file: the entries past the cap are not read.
    if (isViewsEntry(entry) && !planner.add(entry)) break;
  }

  return new PlannedViews(planner.plan());
}

/**
 * What draws the views of a replay, or none when the replay draws none: `--json` writes entries as
 * they are, and a replay that does not read the views channel (`selected` lacks it) has no view to
 * draw. The first pass reads the views channel alone, through `entriesOf`, before anything is
 * written, because a view is drawn where it first appears and its last state is not known until
 * the end. With `--step` there is no first pass: each change is drawn as it comes. A conversation
 * with no views channel costs nothing.
 */
export async function viewsDrawerFor(params: {
  options: ReplayOptions;
  selected: readonly ChannelFile[];
  entriesOf: (channel: ChannelFile) => AsyncIterable<ReplayEntry>;
}): Promise<ViewsDrawer | undefined> {
  const { options, selected, entriesOf } = params;
  const channel = selected.find((file) => file.channel === VIEWS_CHANNEL_NAME);

  if (options.json || channel === undefined) return undefined;

  if (options.step === true) return new SteppedViews();

  return planFrom(entriesOf(channel));
}
