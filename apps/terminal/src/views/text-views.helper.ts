import type { UiRuntime } from '@sheavly/ui-runtime/runtime/runtime.types';
import { renderTextUi } from '@sheavly/ui-runtime/text/text-ui.utils';
import type { SafeText } from '../render/terminal-text.types.js';
import { plainTerminalText } from '../render/terminal-text.utils.js';

/**
 * Every view of `runtime` as the plain text the `classic` and `plain` modes write (they are not
 * React): the runtime's text UI, each view under its attribution label and drawn without styling,
 * the status as one line. The protocol already makes the text safe; `plainTerminalText` runs over
 * it again so what is written is escaped by the terminal's own rule too, and it keeps the line
 * breaks. No screen calls it yet: the chat's `classic` and `plain` modes draw no views.
 */
export function textOfViews(runtime: UiRuntime): SafeText {
  return plainTerminalText(renderTextUi(runtime));
}
