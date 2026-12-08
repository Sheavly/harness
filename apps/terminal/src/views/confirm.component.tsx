import { Box } from 'ink';
import type { ReactNode } from 'react';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { DEFAULT_CANCEL_LABEL } from '@sheavly/protocol/view/view-text.constants';
import { terminalBlock } from './safe-lines.utils.js';
import { inlineWords } from './view-bounds.utils.js';
import { ViewButtons } from './view-buttons.component.js';
import { NarrowedEnvironment } from './view-environment.component.js';
import { ViewRow } from './view-row.component.js';
import { INDENT_CELLS } from './views.constants.js';

/**
 * The `confirm` component, drawn and inert: the title in bold behind its tone's mark (`⚠`
 * warning, `✗` danger, so the danger reads in text and not by colour), the message, the child it
 * gates (a button, form or choice, as the runtime drew it) set in, then the confirm button, in the
 * danger style for a danger, and the cancel button: a confirm can always be cancelled, so one
 * that names no label shows the protocol's default, as the text renderer does. Nothing can be confirmed
 * here, and the child's action is out of reach, which is what a gate asks of a UI that cannot
 * honour it.
 */
export function ConfirmView(props: {
  component: ViewComponentOf<'confirm'>;
  children?: ReactNode;
}) {
  const { title, message, tone, confirmLabel, cancelLabel } = props.component;

  return (
    <Box flexDirection="column">
      <ViewRow text={terminalBlock(inlineWords(title))} tone={tone} bold />
      <ViewRow text={terminalBlock(inlineWords(message))} />
      <Box flexDirection="column" paddingLeft={INDENT_CELLS}>
        <NarrowedEnvironment by={INDENT_CELLS}>{props.children}</NarrowedEnvironment>
      </Box>
      <ViewButtons
        buttons={[
          { label: confirmLabel, style: tone === 'danger' ? 'danger' : 'primary' },
          { label: cancelLabel ?? DEFAULT_CANCEL_LABEL },
        ]}
      />
    </Box>
  );
}
