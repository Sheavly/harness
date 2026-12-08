import { MAX_EXTENSION_TEXT_CHARS } from '@sheavly/protocol/extension/extension.constants';
import type { ExtensionNodeCard } from '../transcript/transcript.types.js';
import { EXTENSION_NODE_FIELD_MAX, EXTENSION_NODE_PREVIEW_MAX } from './render.constants.js';
import type { ExtensionNodeRow } from './render.types.js';
import { oneLine } from './render.utils.js';
import { plainTerminalText } from './terminal-text.utils.js';

/**
 * Third-party text as one escaped line that is at most `max` characters as drawn. Every run of
 * white space (a newline included) becomes one space, every control, format (a direction override,
 * a zero-width or tag character) and separator character is escaped, and a cut keeps whole escapes
 * and ends in an ellipsis. `modelLine` cuts first and escapes after, so its line can grow six times
 * past its cap; this one counts what is drawn.
 */
export function extensionLine(params: { text: string; max: number }): string {
  const { text, max } = params;
  const flat = text.replace(/\s+/g, ' ').trim();
  const whole = plainTerminalText(flat.slice(0, max));

  if (flat.length <= max && whole.length <= max) return whole;

  let line = '';

  // Code points, so a cut never splits a surrogate pair; the loop ends at the cap, not the text.
  for (const character of flat) {
    const piece = plainTerminalText(character);

    if (line.length + piece.length > max - 1) break;
    line += piece;
  }

  return `${line}…`;
}

/**
 * What an extension's event says as the look draws it: its name and its text, each one escaped
 * line (the text cut at the cap an event holds), so it cannot imitate other output.
 */
export function extensionEventFields(params: { extension: string; text: string }): {
  extension: string;
  text: string;
} {
  return {
    extension: plainTerminalText(params.extension),
    text: plainTerminalText(oneLine({ text: params.text, max: MAX_EXTENSION_TEXT_CHARS })),
  };
}

/**
 * The row an extension's node is drawn as: its kind, title, state, status text and a preview of its
 * `text`, each a capped escaped line. The preview is left out when the `text` only repeats the
 * title, which is what the host puts there until the extension sets one.
 */
export function extensionNodeRow(node: ExtensionNodeCard): ExtensionNodeRow {
  const field = (text: string) => extensionLine({ text, max: EXTENSION_NODE_FIELD_MAX });
  const flat = (text: string) => text.replace(/\s+/g, ' ').trim();
  // Compared before either is cut: a long title is cut at the field's cap and the same text at the
  // preview's, so the two drawn lines differ although the words are the same.
  const repeatsTitle = flat(node.text) === flat(node.title);

  return {
    kind: field(node.kind),
    title: field(node.title),
    state: node.state,
    status: field(node.status ?? ''),
    preview: repeatsTitle
      ? ''
      : extensionLine({ text: node.text, max: EXTENSION_NODE_PREVIEW_MAX }),
  };
}
