import { describe, expect, it } from 'vitest';
import { parseWorkerOutput } from '../image-scale-output.validator.js';

const parse = (value: unknown, maxFiles = 3) =>
  parseWorkerOutput({ value, mediaType: 'image/png', maxFiles });
const file = (bytes = new Uint8Array([1, 2, 3]), mediaType = 'image/png') => ({ bytes, mediaType });
// A good answer, changed in one way: each case below fails for its own reason.
const answer = (change: object) => ({ status: 'ok', files: [file()], turned: false, ...change });

describe('the check of what the worker posts', () => {
  it('takes files within what the plan made, in the media type asked for, and which plan was used', () => {
    expect(parse(answer({ files: [file(), file()], turned: true }))).toEqual({
      status: 'ok',
      files: [file(), file()],
      turned: true,
    });
  });

  it('takes the worker’s own verdict that it could not read the file', () => {
    expect(parse({ status: 'unreadable' })).toEqual({ status: 'unreadable' });
  });

  it.each([
    ['not an object', 'ok'],
    ['an unknown status', answer({ status: 'done' })],
    ['no word of which plan was used', answer({ turned: undefined })],
    ['a turned flag that is not a boolean', answer({ turned: 'yes' })],
    ['no files', answer({ files: [] })],
    ['files that are not a list', answer({ files: 'x' })],
    ['more files than the plan made', answer({ files: [file(), file(), file(), file()] })],
    ['a file in another media type', answer({ files: [file(undefined, 'image/jpeg')] })],
    ['a file with no bytes', answer({ files: [file(new Uint8Array())] })],
    ['bytes that are not bytes', answer({ files: [{ bytes: 'abc', mediaType: 'image/png' }] })],
  ])('calls %s a failed worker, which is no verdict on the file', (_, value) => {
    expect(parse(value)).toEqual({ status: 'failed' });
  });
});
