import { stripVTControlCharacters } from 'node:util';
import { MAX_KEPT_OUTPUTS, MAX_KEPT_OUTPUT_CHARS } from './outputs.constants.js';
import type { KeptStepOutput } from './outputs.types.js';

/**
 * The last `MAX_KEPT_OUTPUT_CHARS` of `content`, cut before stripping so a huge output is not
 * processed whole. A cut starts after the first line break, so it cannot leave the tail of an
 * escape code behind as text.
 */
function endOf(content: string): string {
  if (content.length <= MAX_KEPT_OUTPUT_CHARS) return content;

  const cut = content.slice(-MAX_KEPT_OUTPUT_CHARS);
  const lineStart = cut.indexOf('\n') + 1;

  return cut.slice(lineStart);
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
  keep(params: { title: string; content: string; lines: number }): KeptStepOutput {
    const content = stripVTControlCharacters(endOf(params.content));
    const output = { number: this.#next, title: params.title, content, lines: params.lines };

    this.#next += 1;
    this.#outputs.push(output);
    if (this.#outputs.length > MAX_KEPT_OUTPUTS) this.#outputs.shift();

    return output;
  }
}
