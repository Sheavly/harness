import { useViews } from '@sheavly/ui-react/views/views.helper';
import { viewId } from '@sheavly/ui-runtime/runtime/runtime-placement.utils';
import { TranscriptRow } from './transcript-row.component.js';
import { LAYOUT_TEXT } from './views.constants.js';
import { useStickToBottom } from './use-stick-to-bottom.helper.js';

/**
 * The transcript: the one region of the page that scrolls, and the one that follows the end while
 * the reader is at it. A reader who scrolled up to read is left there and offered a way back. How
 * many of the oldest items are not drawn is said at the top, so a long conversation never looks
 * whole when it is not.
 */
export function TranscriptPane(props: { leftOut: number }) {
  const { leftOut } = props;
  const views = useViews('transcript');
  const { scroller, content, onScroll, atEnd, jumpToEnd } = useStickToBottom();

  return (
    <div className="sw-transcript-wrap">
      <div
        className="sw-transcript"
        role="region"
        aria-label={LAYOUT_TEXT.transcript}
        ref={scroller}
        onScroll={onScroll}
        tabIndex={0}
      >
        <div className="sw-transcript-content" ref={content}>
          {leftOut > 0 && (
            <p className="sw-earlier">
              {leftOut} {LAYOUT_TEXT.earlier}
            </p>
          )}
          {views.map((view) => (
            <TranscriptRow key={viewId(view)} view={view} />
          ))}
        </div>
      </div>
      {!atEnd && (
        <button type="button" className="sw-jump" onClick={jumpToEnd}>
          {LAYOUT_TEXT.jump}
        </button>
      )}
    </div>
  );
}
