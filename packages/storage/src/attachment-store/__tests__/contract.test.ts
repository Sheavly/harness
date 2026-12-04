import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { describeAttachmentStore } from '@sheavly/testing/store/attachment-contract.fake';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FileAttachmentStore } from '../attachment-store.service.js';

const temp = useTempFolder('file-attachments-contract-');
let conversations = 0;
const conversationOf = new WeakMap<FileAttachmentStore, string>();

describeAttachmentStore({
  name: 'FileAttachmentStore',
  // Every call is another conversation, with its own folder; it exists, as a stored one does.
  make: async (limits) => {
    conversations += 1;

    const conversation = path.join(temp.path(), `conversation-${String(conversations)}`);

    await mkdir(conversation);

    const store = new FileAttachmentStore({
      folder: path.join(conversation, 'attachments'),
      ...(limits && { limits }),
    });

    conversationOf.set(store, conversation);

    return store;
  },
  // Deleting a conversation retires its store, then removes its folder.
  retire: async (store) => {
    await store.retire();
    await rm(conversationOf.get(store) ?? '', { recursive: true, force: true });
  },
});
