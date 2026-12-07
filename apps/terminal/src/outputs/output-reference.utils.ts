import { OUTPUT_REF_LABEL } from '@sheavly/protocol/output/output.constants';
import { OUTPUT_REFERENCE_NOTES, OUTPUT_REFERENCE_UUID as UUID } from './outputs.constants.js';

/** The exact line `renderOutputReference` (core) writes first: the reference, its size and state. */
const REFERENCE_LINE = new RegExp(
  `^Full output: ${OUTPUT_REF_LABEL}${UUID} \\(\\d+ bytes stored, (still capturing, more may arrive|complete|INCOMPLETE(?:: [^\\n]*)?)\\)$`,
);

const [PREVIEW_NOTE, INCOMPLETE_NOTE] = OUTPUT_REFERENCE_NOTES;

/** The notes core writes under the reference of a log in this state: the preview note only when cut. */
function notesMatch(params: { state: string; notes: string[] }): boolean {
  const { state, notes } = params;
  const [first, second] = notes;

  if (state.startsWith('INCOMPLETE')) {
    return notes.length === 1
      ? first === INCOMPLETE_NOTE
      : notes.length === 2 && first === PREVIEW_NOTE && second === INCOMPLETE_NOTE;
  }

  return notes.length === 0 || (notes.length === 1 && first === PREVIEW_NOTE);
}

/** The last `count` lines of `content` with where each starts, without splitting the whole text. */
function lastLines(params: { content: string; count: number }) {
  const { content, count } = params;
  const found: { text: string; start: number }[] = [];
  let end = content.length;

  while (found.length < count) {
    const newline = end > 0 ? content.lastIndexOf('\n', end - 1) : -1;

    found.unshift({ text: content.slice(newline + 1, end), start: newline + 1 });

    if (newline < 0) break;

    end = newline;
  }

  return found;
}

/**
 * The result of a shell tool (`run_command`, `start_service`) without the lines the harness adds for
 * the model: its `Full output: output_ref=…` line and the notes core writes under it for that
 * state. The result carries no structured marker the screen can read, so the text is all there is
 * to go by: it is removed only from a shell tool's result, only at its end, and only when the
 * notes are the ones core writes for the state the line names. Any other tool (a file read, a
 * search) printed its own text and keeps every line. A command that prints a line shaped exactly
 * like the harness's, as its LAST line, still has that one line hidden from the preview (the
 * model sees the whole result).
 */
export function withoutOutputReference(params: { content: string; runsCommand: boolean }): string {
  const { content, runsCommand } = params;

  if (!runsCommand) return content;

  const tail = lastLines({ content, count: OUTPUT_REFERENCE_NOTES.length + 1 });

  for (let notes = 0; notes < tail.length; notes += 1) {
    const reference = tail[tail.length - 1 - notes];
    const state = reference && REFERENCE_LINE.exec(reference.text)?.[1];

    if (
      reference &&
      state &&
      notesMatch({ state, notes: tail.slice(tail.length - notes).map((line) => line.text) })
    ) {
      return content.slice(0, Math.max(reference.start - 1, 0));
    }
  }

  return content;
}
