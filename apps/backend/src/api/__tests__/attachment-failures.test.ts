import { HTTPException } from 'hono/http-exception';
import { describe, expect, it } from 'vitest';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import { toApiFailure } from '../api.utils.js';

describe('how the API answers an attachment that cannot be kept', () => {
  it.each([
    ['not_found', 404, 'not_found'],
    ['unsupported_type', 415, 'unsupported_type'],
    ['invalid_attachment', 422, 'invalid_attachment'],
    ['quota_exceeded', 507, 'quota_exceeded'],
  ] as const)('%s is a %s answer with the code %s, and its own message', (reason, status, code) => {
    const message = 'Send the file itself, unchanged.';

    expect(toApiFailure(new AttachmentError({ reason, message }))).toEqual({
      status,
      code,
      message,
    });
  });

  it('answers a failing store as storage_failed with fixed text, apart from a full conversation by its code', () => {
    const failure = toApiFailure(
      new AttachmentError({
        reason: 'unavailable',
        message: 'The attachment is unavailable: ENOENT /home/someone/.sheavly/secret',
        cause: new Error('ENOENT /home/someone/.sheavly/secret'),
      }),
    );

    expect(failure).toMatchObject({ status: 507, code: 'storage_failed' });
    expect(JSON.stringify(failure)).not.toContain('/home/someone');
  });

  it('answers a body over what a route reads as payload_too_large, 413', () => {
    expect(toApiFailure(new HTTPException(413, { message: 'The body is over 10 bytes' }))).toEqual({
      status: 413,
      code: 'payload_too_large',
      message: 'The body is over 10 bytes',
    });
  });

  it('gives every way an attachment fails its own code, so a client tells them apart', () => {
    const reasons = [
      'not_found',
      'unsupported_type',
      'invalid_attachment',
      'quota_exceeded',
      'unavailable',
    ] as const;
    const codes = reasons.map(
      (reason) => toApiFailure(new AttachmentError({ reason, message: 'x' })).code,
    );

    expect(new Set(codes).size).toBe(reasons.length);
  });
});
