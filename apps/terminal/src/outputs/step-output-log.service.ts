import { stripVTControlCharacters } from 'node:util';
import { MAX_KEPT_OUTPUTS, MAX_KEPT_OUTPUT_CHARS } from './outputs.constants.js';
import type { KeptStepOutput, SourceLines } from './outputs.types.js';

/**
 * The last `MAX_KEPT_OUTPUT_CHARS` of `content`, cut before stripping so a huge output is not
 * processed whole. A cut starts after the first line break, so it cannot leave the tail of an
 * escape code behind as text.
 */
function endOf(content: string): { text: string; droppedLines: number } {
  if (content.length <= MAX_KEPT_OUTPUT_CHARS) return { text: content, droppedLines: 0 };

  const cut = content.slice(-MAX_KEPT_OUTPUT_CHARS);
  const lineStart = cut.indexOf('\n') + 1;
  const start = content.length - cut.length + lineStart;

  return {
    text: cut.slice(lineStart),
    droppedLines: content.slice(0, start).split('\n').length - 1,
  };
}

/**
 * A file's numbering moved past the lines `endOf` dropped, so a row keeps its own line number.
 * (`read_file` caps a read at 100,000 characters, so today this only matters for a larger source.)
 */
function sourceAfterCut(params: { source: SourceLines | undefined; droppedLines: number }): {
  source?: SourceLines;
} {
  const { source, droppedLines } = params;

  return source ? { source: { ...source, firstLine: source.firstLine + droppedLines } } : {};
}

/**
 * The outputs of steps whose preview left lines out, numbered from 1, so the screen can show them
 * cut as they happen and in full when asked. Like `FailureLog`, it keeps what the terminal has
 * seen; unlike it, it keeps no more than `MAX_KEPT_OUTPUTS`, the oldest giving way, since
 * a successful step is far more common than a failed one.
 */
export class StepOutputLog {
  readonly #outputs: KeptStepOutput[] = [];
  #next = 1;

  /** The outputs kept, oldest first. */
  get outputs(): readonly KeptStepOutput[] {
    return this.#outputs;
  }

  /** Keeps `content` as the next numbered output, and returns it. */
  keep(params: {
    title: string;
    content: string;
    lines: number;
    source?: SourceLines;
  }): KeptStepOutput {
    const { text, droppedLines } = endOf(params.content);
    const output: KeptStepOutput = {
      number: this.#next,
      title: params.title,
      content: stripVTControlCharacters(text),
      lines: params.lines,
      ...sourceAfterCut({ source: params.source, droppedLines }),
    };

    this.#next += 1;
    this.#outputs.push(output);
    if (this.#outputs.length > MAX_KEPT_OUTPUTS) this.#outputs.shift();

    return output;
  }
}
