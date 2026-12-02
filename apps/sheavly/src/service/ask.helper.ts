import type { Readable, Writable } from 'node:stream';
import { createInterface } from 'node:readline/promises';

/**
 * Asks `question` on the terminal and says whether the answer was yes (`y` or `yes`, any case).
 * Anything else, an empty line included, is no: a question about changing the user's system never
 * goes ahead on a guess. It needs a terminal; the caller checks before asking.
 */
export function askYesNo(question: string): Promise<boolean> {
  return askYesNoOn({ input: process.stdin, output: process.stdout })(question);
}

/**
 * `askYesNo` on other streams: the question is written to `output` and one line is read from
 * `input`. A test passes streams it controls; a stream that ends before a line (end of input,
 * Ctrl+D) is no, as every other answer but yes is, so no caller waits on an answer that cannot
 * come. `service install` shares this reader and a no is its safe default too.
 */
export function askYesNoOn(streams: {
  input: Readable;
  output: Writable;
}): (question: string) => Promise<boolean> {
  return async (question) => {
    const lines = createInterface(streams);

    // `question` stays pending when the input ends, so the close event settles it as no.
    const ended = new Promise<string>((resolve) => lines.once('close', () => resolve('')));

    try {
      const answer = await Promise.race([lines.question(question), ended]);

      return /^y(es)?$/i.test(answer.trim());
    } finally {
      lines.close();
    }
  };
}
