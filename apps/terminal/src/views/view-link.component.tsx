import { Text } from 'ink';
import type { ViewLinkTarget } from '@sheavly/protocol/view/view.types';
import { linkDestination, openableUrl } from '../links/link-target.utils.js';
import { linkedLabel } from '../links/links.helper.js';
import { terminalLine } from './safe-lines.utils.js';
import { useViewEnvironment } from './view-environment.component.js';
import { limitChars } from './view-bounds.utils.js';

/**
 * A link as text: its label, underlined, and its destination in `<>` after it, always both, so a
 * label that names one place cannot hide that the link goes to another. A label that is the
 * destination is drawn once. Both are escaped here. The label (or the destination alone) is an
 * OSC 8 link only when the target is a URL the protocol's check passes and the terminal opens
 * links and the destination is shown whole (a longer one is cut when drawn, and is no link); the
 * destination stays visible text either way. The only escape this draws is that OSC 8,
 * made after the text was escaped, from a URL with no control character.
 */
export function ViewLink(props: { target: ViewLinkTarget; label?: string }) {
  const { target, label } = props;
  const { palette, noColor } = useViewEnvironment();
  const destination = terminalLine(limitChars({ text: linkDestination(target) }));
  const cleanLabel = label === undefined ? '' : terminalLine(limitChars({ text: label }));
  const showsDestination = cleanLabel !== '' && cleanLabel !== destination;
  const shownLabel = showsDestination ? cleanLabel : destination;
  const openable = openableUrl(target);
  // A URL the shown destination cuts is not made a link: what the reader checks is what it opens.
  const url =
    openable !== undefined && limitChars({ text: openable }) === openable ? openable : undefined;
  const first = url === undefined ? shownLabel : linkedLabel({ label: shownLabel, url });

  return (
    <Text>
      <Text underline {...(!noColor && { color: palette.colors.text.accent })}>
        {first}
      </Text>
      {showsDestination && <Text dimColor>{` <${destination}>`}</Text>}
    </Text>
  );
}
