import { now } from '@sheavly/core/clock/clock.helper';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { OptionalSurface } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import type { SourcePort } from '@sheavly/ui-runtime/live/live.types';
import type { ResolvedView } from '@sheavly/ui-runtime/runtime/runtime.types';
import { viewFeedOf } from '../client/views-feed.helper.js';
import type { ViewsWatcher } from '../client/client.types.js';
import { modelLine } from '../render/render.utils.js';
import { describeFailure } from '../render/terminal-text.utils.js';
import type { ViewsHost } from '../react-screen/react-screen.types.js';
import { ViewsFooter } from '../react-screen/views-footer.service.js';
import { VIEWS_NOTICE_REASON_MAX } from './tui.constants.js';

/**
 * Why the views failed, for a notice: a backend may have written the reason, so it is one escaped
 * line, cut short, or a newline in it would print rows of its own.
 */
function viewsFailureReason(caughtError: unknown): string {
  return modelLine({ text: describeFailure(caughtError), max: VIEWS_NOTICE_REASON_MAX });
}

/**
 * A `ViewsFooter` following the conversation's views through `watch`, with what a screen says of
 * them in one `notice` each: that the feed was lost (the footer then stops drawing what nothing
 * would remove), and the first view that could not be drawn. A backend with no views channel says
 * nothing. `footer` is the rest of the footer's parameters, which are the screen's own.
 */
export function followedFooter(params: {
  watch: ViewsWatcher;
  notice: (text: string) => void;
  footer: Omit<ConstructorParameters<typeof ViewsFooter>[0], 'feed' | 'now' | 'onDrawFailure'>;
}): ViewsFooter {
  const { watch, notice } = params;
  const footer: ViewsFooter = new ViewsFooter({
    ...params.footer,
    feed: viewFeedOf({
      watch,
      onFailure: (caughtError) => {
        // The feed fails after the footer is made (its watch ends), never inside its constructor.
        footer.feedLost();
        notice(`✗ lost the views: ${viewsFailureReason(caughtError)}`);
      },
    }),
    now,
    onDrawFailure: (caughtError) =>
      notice(`✗ a view could not be drawn: ${viewsFailureReason(caughtError)}`),
  });

  return footer;
}

/**
 * Writes what the views have live and stops them (none: nothing to close), then runs `then`
 * whatever that did: leaving the chat must end its subscriptions and give the terminal back even
 * when the views fail. A failure of the views is still thrown, after `then`.
 */
export function closeViewsThen(params: {
  views: Pick<ViewsFooter, 'close'> | undefined;
  then: () => void;
}): void {
  try {
    params.views?.close();
  } finally {
    params.then();
  }
}

/**
 * Shows the conversation's transcript views (the ones `accept` picks) in `view`'s footer while they change and writes each
 * to the scrollback, through `write`, when it is done (`ViewsFooter`); its status views show in
 * the status line while they live and are never written; a view anchored to a node whose card
 * `anchorTitle` knows has a row naming it. A backend with no views channel shows nothing and says
 * nothing; one that cannot be followed, at the start or later, is said in one `notice` and what is
 * live stays where it is, to be written when it is idle or the run ends; the status views leave
 * the status line, as nothing would remove them. A view that cannot be drawn is told once in a
 * `notice`, and drawn as one fixed row. Starts following at once; call `close()` of the result to
 * write what is live and stop.
 */
export function followViews(params: {
  watch: ViewsWatcher;
  view: ViewsHost;
  write: (text: string) => void;
  notice: (text: string) => void;
  /** The title of the card of a node this terminal has heard, for the label of a view anchored to it. */
  anchorTitle?: (node: NodeId) => string | undefined;
  /** The optional surfaces the screen draws (the chat's by default); a view for another is a transcript view. */
  surfaces?: readonly OptionalSurface[];
  /** Picks the transcript views the footer follows (all by default). */
  accept?: (views: readonly ResolvedView[]) => readonly ResolvedView[];
  /** Where the output of the nodes the views' logs bind comes from; without it a log shows the name of its node. */
  sources?: SourcePort;
}): ViewsFooter {
  const { watch, view, write, notice } = params;
  const footer = followedFooter({
    watch,
    notice,
    footer: {
      columns: () => view.columns,
      palette: view.palette,
      noColor: () => view.plain === true,
      write,
      redraw: () => view.requestRender(),
      ...(params.anchorTitle && { anchorTitle: params.anchorTitle }),
      ...(params.surfaces && { surfaces: params.surfaces }),
      ...(params.accept && { accept: params.accept }),
      ...(params.sources && { sources: params.sources }),
    },
  });

  view.setViews(footer);

  return footer;
}
