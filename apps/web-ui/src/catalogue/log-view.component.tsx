import { LIVE_FAILED_NOTE } from '@sheavly/ui-runtime/text/text.constants';
import { SCREEN_READER_CLASS } from './catalogue.constants.js';
import type { LogLine, LogViewProps } from './catalogue.types.js';
import { useFollowBottom } from './follow-bottom.helper.js';
import { InlineRuns } from './inline-runs.component.js';
import { useSlotToken } from './slot-token.helper.js';
import { toneOf, toneWord } from './tone.utils.js';

/** One line: its runs, and the tone it names, which a tone that means something also says in a word. */
function Line(props: { line: LogLine }) {
  const { runs, tone } = props.line;
  const drawn = tone === undefined ? undefined : toneOf(tone);
  const word = drawn === undefined ? undefined : toneWord(drawn);

  return (
    <span className="sw-log-line" {...(drawn !== undefined && { 'data-tone': drawn })}>
      {word !== undefined && <span className={SCREEN_READER_CLASS}>{word}: </span>}
      <InlineRuns inline={runs} />
      {'\n'}
    </span>
  );
}

/**
 * A log: its title over a block of lines that a keyboard can scroll. It is not `role="log"`, which
 * is a live region that would read out every line as it arrives; the spec says only a failure is
 * said. A log fed by a source has a status paragraph from the first render, so a screen reader is
 * already listening when the text arrives, and it says the failure and nothing else. With `follow`
 * the end stays in view, unless the reader scrolled up. At most 2,000 lines are drawn, the newest.
 */
export function LogView(props: LogViewProps) {
  const { title, lines, hidden, failed, bound, follow, widthClass } = props;
  const titleToken = useSlotToken('title');
  const { ref, onScroll } = useFollowBottom({ enabled: follow, changed: lines.length });

  return (
    <div
      className="sw-log"
      data-width={widthClass}
      {...(title !== undefined && { role: 'group', 'aria-labelledby': titleToken })}
    >
      {title !== undefined && (
        <p className="sw-log-title" id={titleToken}>
          <InlineRuns inline={title} />
        </p>
      )}
      <pre className="sw-log-block" tabIndex={0} ref={ref} onScroll={onScroll}>
        {hidden > 0 && (
          <span className="sw-log-cut">
            {hidden} earlier lines not shown
            {'\n'}
          </span>
        )}
        {lines.map((line, index) => (
          // A line has no id, and the newest are the ones kept: its place is its identity.
          <Line key={index} line={line} />
        ))}
      </pre>
      {bound && (
        <p className="sw-log-status" role="status">
          {failed ? LIVE_FAILED_NOTE : ''}
        </p>
      )}
    </div>
  );
}
