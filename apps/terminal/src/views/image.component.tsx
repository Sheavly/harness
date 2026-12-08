import { Box } from 'ink';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { terminalBlock, terminalLine } from './safe-lines.utils.js';
import { limitChars } from './view-bounds.utils.js';
import { ViewText } from './view-text.component.js';
import { IMAGE_MARK } from './views.constants.js';

/**
 * The `image` component: its alt text and the attachment it names, drawn as an image that is
 * not shown (the attachment is never fetched). The alt text is the author's, so it is escaped
 * like any text, and the second row says in the terminal's own words what this is.
 */
export function ImageView(props: { component: ViewComponentOf<'image'> }) {
  const { alt, attachment, size } = props.component;
  const sized = size === undefined ? '' : `, ${size}`;

  return (
    <Box flexDirection="column">
      <ViewText
        text={terminalBlock(`${IMAGE_MARK} [image: ${terminalLine(limitChars({ text: alt }))}]`)}
      />
      <ViewText text={terminalBlock(`image not shown${sized} · attachment:${attachment}`)} dim />
    </Box>
  );
}
