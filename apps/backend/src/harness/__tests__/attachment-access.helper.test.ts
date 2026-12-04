import { describe, expect, it } from 'vitest';
import { AttachmentTypes } from '@sheavly/core/attachment/attachment-types.service';
import { MemoryAttachments } from '@sheavly/core/attachment/memory-attachments.service';
import { AttachmentTypesNotReadyError } from '../../errors/attachment-store.errors.js';
import { lateAttachmentAccess } from '../attachment-access.helper.js';

describe('lateAttachmentAccess', () => {
  it('throws when the types are read before setTypes, and gives them after', () => {
    const store = new MemoryAttachments();
    const { access, setTypes } = lateAttachmentAccess(store);
    const types = new AttachmentTypes([]);

    expect(access.store).toBe(store);
    expect(() => access.types()).toThrow(AttachmentTypesNotReadyError);

    setTypes(types);

    expect(access.types()).toBe(types);
  });
});
