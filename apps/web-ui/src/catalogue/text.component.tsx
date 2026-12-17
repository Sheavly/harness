import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import type { ReactCatalogueProps } from '@sheavly/ui-react/react-catalogue/react-catalogue.types';
import { SCREEN_READER_CLASS } from './catalogue.constants.js';
import { InlineRuns } from './inline-runs.component.js';
import { sizeOf, wrapOf } from './look.utils.js';
import { toneOf, toneWord } from './tone.utils.js';

/**
 * The `text` component: a paragraph of inline text, in its size and tone. Line breaks in it are
 * kept. A tone that means something is also said in a word a screen reader reads, so colour is
 * never the only signal. Text with nothing in it draws nothing.
 */
export function Text(props: ReactCatalogueProps<ViewComponentOf<'text'>>) {
  const { content, size, tone, wrap } = props.component;

  if (content === '' || (Array.isArray(content) && content.length === 0)) {
    return null;
  }

  const drawnTone = toneOf(tone);
  const word = tone === undefined ? undefined : toneWord(drawnTone);
  // One line cut with an ellipsis could cut off the destination a link always prints.
  const holdsLink = Array.isArray(content) && content.some((run) => run.href !== undefined);
  const drawnWrap = holdsLink ? 'wrap' : wrapOf(wrap);

  return (
    <p className="sw-text" data-size={sizeOf(size)} data-wrap={drawnWrap} data-tone={drawnTone}>
      {word !== undefined && <span className={SCREEN_READER_CLASS}>{word}: </span>}
      <InlineRuns inline={content} />
    </p>
  );
}
