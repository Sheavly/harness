import { describe, expect, it } from 'vitest';
import { parseWorkerOutput } from '../image-scale-output.validator.js';

const parse = (value: unknown, maxFiles = 3) =>
  parseWorkerOutput({ value, mediaType: 'image/png', maxFiles });
const file = (bytes = new Uint8Array([1, 2, 3]), mediaType = 'image/png') => ({ bytes, mediaType });

describe('the check of what the worker posts', () => {
  it('takes files within what the plan made, in the media type asked for', () => {
    expect(parse({ status: 'ok', files: [file(), file()] })).toEqual({
      status: 'ok',
      files: [file(), file()],
    });
  });

  it('takes the worker’s own verdict that it could not read the file', () => {
    expect(parse({ status: 'unreadable' })).toEqual({ status: 'unreadable' });
  });

  it.each([
    ['not an object', 'ok'],
    ['an unknown status', { status: 'done', files: [file()] }],
    ['no files', { status: 'ok', files: [] }],
    ['files that are not a list', { status: 'ok', files: 'x' }],
    ['more files than the plan made', { status: 'ok', files: [file(), file(), file(), file()] }],
    ['a file in another media type', { status: 'ok', files: [file(undefined, 'image/jpeg')] }],
    ['a file with no bytes', { status: 'ok', files: [file(new Uint8Array())] }],
    [
      'bytes that are not bytes',
      { status: 'ok', files: [{ bytes: 'abc', mediaType: 'image/png' }] },
    ],
  ])('calls %s a failed worker, which is no verdict on the file', (_, value) => {
    expect(parse(value)).toEqual({ status: 'failed' });
  });
});
