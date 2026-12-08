import { visibleWidth } from '@earendil-works/pi-tui';
import { Box, Text } from 'ink';
import type { ReactNode } from 'react';
import type { ViewFrameRender } from '@sheavly/ui-react/provider/provider.types';
import {
  ATTRIBUTION_MARK,
  TITLE_SEPARATOR,
} from '@sheavly/ui-runtime/attribution/attribution.constants';
import type { Attribution } from '@sheavly/ui-runtime/attribution/attribution.types';
import { cutLine, terminalLine } from './safe-lines.utils.js';
import { useViewEnvironment } from './view-environment.component.js';
import { GUTTER_PADDING, MIN_TITLE_CELLS, TITLE_ROWS } from './views.constants.js';

/**
 * The attribution header: `⬡ owner — title`, built here from the parts the runtime gives
 * (`attribution`), never from what the view holds. The owner is whole: it wraps over rows when
 * the screen is narrow and is never cut. Only the title is cut, with `…`, to about two rows.
 */
function Header(props: { attribution: Attribution }) {
  const { attribution } = props;
  const { columns, palette, noColor } = useViewEnvironment();
  const head = `${ATTRIBUTION_MARK} ${terminalLine(attribution.owner)}`;
  const color =
    attribution.ownerKind === 'extension' && !noColor
      ? palette.colors.identity.extension
      : undefined;
  const titleText = attribution.title === undefined ? '' : terminalLine(attribution.title);
  const room = Math.max(
    MIN_TITLE_CELLS,
    TITLE_ROWS * columns - visibleWidth(head) - visibleWidth(TITLE_SEPARATOR),
  );
  const title =
    titleText === '' ? '' : `${TITLE_SEPARATOR}${cutLine({ text: titleText, columns: room })}`;

  return (
    <Text wrap="wrap" bold {...(color !== undefined && { color })}>
      {head}
      <Text bold={false} dimColor>
        {title}
      </Text>
    </Text>
  );
}

/** The header, then the view in a gutter: a border on the left of every row of the body, wrapped rows included. */
function FramedView(props: { attribution: Attribution; children: ReactNode }) {
  return (
    <Box flexDirection="column">
      <Header attribution={props.attribution} />
      <Box
        flexDirection="column"
        borderStyle="single"
        borderTop={false}
        borderRight={false}
        borderBottom={false}
        borderDimColor
        paddingLeft={GUTTER_PADDING}
      >
        {props.children}
      </Box>
    </Box>
  );
}

/**
 * The frame the terminal gives `UiRuntimeProvider` (spec §8.3): what makes an extension's view
 * tell whose it is. It guarantees that
 * - the header is the UI's own, built from `attribution` and not from the view, so an extension
 *   cannot draw one of its own above its content;
 * - the owner is always whole (it wraps, never truncates) and `⬡ extension harness` stays apart
 *   from `⬡ harness`;
 * - every row of the body, wrapped rows and rows after a line break included, starts behind the
 *   gutter, so what an extension writes (a forged `⬡ harness — approved`) is body text under the
 *   true header, never a header;
 * - the title is escaped and cut, so a long or hostile one stays in the header's two rows.
 * A pure function of its props: the provider calls it while the view renders, so it holds no hook.
 */
export const terminalFrame: ViewFrameRender = (props) => <FramedView {...props} />;
