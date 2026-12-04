import type { AttachmentTypes } from '@sheavly/core/attachment/attachment-types.service';
import type { AttachmentStore } from '@sheavly/core/attachment/attachment.types';
import type { AttachmentAccess } from '@sheavly/host/run-services/run-services.types';
import { AttachmentTypesNotReadyError } from '../errors/attachment-store.errors.js';

/**
 * What the `attachments` run service reads one conversation's files with. The run services are
 * built before the extensions activate and the run's types are made from what they contribute, so
 * the types are set once they exist (`setTypes`, called by the harness right after) and a read
 * before that throws instead of seeing a registry with only some of the types.
 */
export function lateAttachmentAccess(store: AttachmentStore): {
  access: AttachmentAccess;
  setTypes: (types: AttachmentTypes) => void;
} {
  let known: AttachmentTypes | undefined;

  return {
    access: {
      store,
      types: () => {
        if (!known) throw new AttachmentTypesNotReadyError();

        return known;
      },
    },
    setTypes: (types) => {
      known = types;
    },
  };
}
