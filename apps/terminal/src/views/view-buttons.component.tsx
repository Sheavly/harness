import { Box } from 'ink';
import type { SafeText } from '../render/terminal-text.types.js';
import { cutLine, terminalBlock } from './safe-lines.utils.js';
import { bodyColumns, limitChars } from './view-bounds.utils.js';
import { useViewEnvironment } from './view-environment.component.js';
import { ViewText } from './view-text.component.js';
import {
  BUTTON_CLOSE,
  BUTTON_FRAME_CELLS,
  BUTTON_GAP_CELLS,
  BUTTON_OPEN,
  BUTTON_STYLE_MARKS,
} from './views.constants.js';
import type { ButtonSpec } from './views.types.js';

/** A button as text: `[ label ]`, the style's mark in front of the label (`[ ✗ label ]`), the label bounded, escaped and cut so the whole button fits `columns`. */
function buttonText(params: { button: ButtonSpec; columns: number }): SafeText {
  const { button, columns } = params;
  const mark = BUTTON_STYLE_MARKS[button.style ?? 'default'];
  const label = cutLine({
    text: limitChars({ text: button.label }),
    columns: columns - BUTTON_FRAME_CELLS,
  });

  return terminalBlock(`${BUTTON_OPEN}${mark === '' ? '' : `${mark} `}${label}${BUTTON_CLOSE}`);
}

/**
 * Buttons drawn but inert (the terminal reads no keys): each is `[ label ]`, side by side and
 * wrapped onto the next row where the next does not fit, so every one is shown at any width and
 * none is wider than the row. The action it would run is not drawn, only its label.
 */
export function ViewButtons(props: { buttons: readonly ButtonSpec[]; indent?: number }) {
  const { buttons, indent = 0 } = props;
  const { columns } = useViewEnvironment();
  const room = bodyColumns(columns) - indent;

  return (
    <Box paddingLeft={indent} flexWrap="wrap" columnGap={BUTTON_GAP_CELLS}>
      {buttons.map((button, at) => (
        <Box key={at} flexShrink={0}>
          <ViewText
            text={buttonText({ button, columns: room })}
            wrap="truncate"
            {...(button.style === 'primary' && { bold: true })}
            {...(button.style === 'subtle' && { dim: true })}
          />
        </Box>
      ))}
    </Box>
  );
}
