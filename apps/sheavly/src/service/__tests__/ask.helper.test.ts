import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { askYesNoOn } from '../ask.helper.js';

/** The answer `askYesNoOn` gives when `typed` is written to its input (`undefined`: it ends). */
function answerTo(typed: string | undefined): Promise<boolean> {
  const input = new PassThrough();
  const output = new PassThrough();
  const answer = askYesNoOn({ input, output })('Go? ');

  if (typed === undefined) input.end();
  else input.write(typed);

  return answer;
}

describe('askYesNoOn', () => {
  it.each(['y\n', 'YES\n', ' yes \n'])('is yes for %j', async (typed) => {
    expect(await answerTo(typed)).toBe(true);
  });

  it.each(['n\n', '\n', 'maybe\n'])('is no for %j', async (typed) => {
    expect(await answerTo(typed)).toBe(false);
  });

  it('is no when the input ends before an answer, instead of waiting for one', async () => {
    expect(await answerTo(undefined)).toBe(false);
  });
});
