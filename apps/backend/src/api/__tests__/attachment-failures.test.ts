import { describe, expect, it } from 'vitest';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import { toApiFailure } from '../api.utils.js';

describe('how the API answers an attachment that cannot be kept', () => {
  it.each([
    ['not_found', 404, 'not_found'],
    ['unsupported_type', 422, 'bad_request'],
    ['invalid_attachment', 422, 'bad_request'],
    ['quota_exceeded', 413, 'storage_failed'],
    ['unavailable', 507, 'storage_failed'],
  ] as const)('%s is a %s answer with the code %s, and its own message', (reason, status, code) => {
    const message = 'Send the file itself, unchanged.';

    expect(toApiFailure(new AttachmentError({ reason, message }))).toEqual({
      status,
      code,
      message,
    });
  });

  it('never repeats what caused the failure', () => {
    const failure = toApiFailure(
      new AttachmentError({
        reason: 'unavailable',
        message: 'The attachment is unavailable: storage failed.',
        cause: new Error('ENOENT /home/someone/.sheavly/secret'),
      }),
    );

    expect(JSON.stringify(failure)).not.toContain('/home/someone');
  });
});
