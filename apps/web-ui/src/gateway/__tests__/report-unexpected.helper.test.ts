import { describe, expect, it } from 'vitest';
import { reportSafely } from '../report-unexpected.helper.js';

describe('reporting an unexpected error', () => {
  it('hands the error to the callback and says it was reported', () => {
    const seen: unknown[] = [];
    const error = new Error('something nobody expected');

    expect(reportSafely({ report: (value) => seen.push(value), error })).toEqual({
      reported: true,
    });
    expect(seen).toEqual([error]);
  });

  it.each([
    ['an Error', new Error('the reporter failed')],
    ['a TypeError', new TypeError('the reporter is not what it was thought to be')],
    ['an error with a code', Object.assign(new Error('the pipe is closed'), { code: 'EPIPE' })],
  ])('survives a callback that throws %s, and says what it threw', (_name, thrown) => {
    const outcome = reportSafely({
      report: () => {
        throw thrown;
      },
      error: new Error('first'),
    });

    expect(outcome).toEqual({ reported: false, failure: thrown });
  });
});
