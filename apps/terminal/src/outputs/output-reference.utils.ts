import { OUTPUT_REF_LABEL } from '@sheavly/protocol/output/output.constants';
import type { ToolOutcomeArtifact } from '@sheavly/protocol/tool-outcome/tool-outcome.types';
import { OUTPUT_REFERENCE_NOTES, OUTPUT_REFERENCE_UUID as UUID } from './outputs.constants.js';

/**
 * The exact line `renderOutputReference` (core) writes first: the reference, its size and state.
 * `id` is a pattern for the id: any UUID, or one id when the result's outcome names it.
 */
function referenceLine(id: string): RegExp {
  return new RegExp(
    `^Full output: ${OUTPUT_REF_LABEL}${id} \\(\\d+ bytes stored, (still capturing, more may arrive|complete|INCOMPLETE(?:: [^\\n]*)?)\\)$`,
  );
}

const ANY_REFERENCE_LINE = referenceLine(UUID);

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
 * The result of a command without the lines the harness adds for the model: its
 * `Full output: output_ref=…` line and the notes core writes under it for that state, only at the
 * result's end and only when the notes are the ones core writes for the state the line names.
 *
 * A result that carries an outcome (`outcome`) names the id the harness wrote, so only the line
 * with exactly that id is removed, and none when the outcome has no `outputRef` (the harness
 * wrote no reference): what a command prints can never be taken for it. A result without an
 * outcome (stored before it existed) has only its text to go by: for a shell tool's result
 * (`runsCommand`) it removes a line shaped like the harness's, so a command that prints such a
 * line as its LAST line still has that one line hidden from the preview (the model sees the
 * whole result). Any other tool (a file read, a search) keeps every line.
 */
export function withoutOutputReference(params: {
  content: string;
  runsCommand: boolean;
  outcome: ToolOutcomeArtifact | undefined;
}): string {
  const { content, runsCommand, outcome } = params;

  if (outcome) {
    return outcome.outputRef === undefined
      ? content
      : withoutReferenceLine({ content, line: referenceLine(outcome.outputRef) });
  }

  return runsCommand ? withoutReferenceLine({ content, line: ANY_REFERENCE_LINE }) : content;
}

function withoutReferenceLine(params: { content: string; line: RegExp }): string {
  const { content, line } = params;
  const tail = lastLines({ content, count: OUTPUT_REFERENCE_NOTES.length + 1 });

  for (let notes = 0; notes < tail.length; notes += 1) {
    const reference = tail[tail.length - 1 - notes];
    const state = reference && line.exec(reference.text)?.[1];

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
