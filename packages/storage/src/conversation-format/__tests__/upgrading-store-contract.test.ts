import path from 'node:path';
import { describeConversationStore } from '@sheavly/testing/store/store-contract.fake';
import { describeStoreGet } from '@sheavly/testing/store/store-get-contract.fake';
import { describeChannelMigrations } from '@sheavly/testing/store/channel-migration-contract.fake';
import { describeChannelSets } from '@sheavly/testing/store/channel-set-contract.fake';
import { describeChannelAdds } from '@sheavly/testing/store/channel-add-contract.fake';
import { describeChannelLimits } from '@sheavly/testing/store/channel-limits-contract.fake';
import { describeChannelLog } from '@sheavly/testing/store/channel-contract.fake';
import type { ChannelLimits } from '@sheavly/core/store/store.types';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { seedLegacyStream } from '../../testing/legacy-stream.fake.js';
import { conversationFolder } from '../../conversation-store/conversation-store.utils.js';
import { FORMAT_VERSION } from '../format-steps.helper.js';
import { writeFormatVersion } from '../format-version.helper.js';
import { openConversationStore } from '../open-conversation-store.helper.js';

// The store the application gets runs every contract suite the raw file store and the memory store
// run: the decoration changes nothing a caller can see while there is nothing to upgrade.
const temp = useTempFolder('upgrading-conversations-');
const NAME = 'UpgradingConversationStore';

const open = (limits?: Partial<ChannelLimits>) =>
  openConversationStore({
    folder: temp.path(),
    onProblem: () => undefined,
    ...(limits && { limits }),
  });

describeConversationStore({
  name: NAME,
  make: () => open(),
  // A stream with no index is a conversation the chain refuses; the one a stream is left beside
  // after the chain is a current one, so the seed stamps it current as the chain would.
  seedStream: async ({ id, entries }) => {
    const conversations = path.join(temp.path(), 'conversations');

    await seedLegacyStream({ conversations, id, lines: entries });
    await writeFormatVersion({
      folder: conversationFolder({ conversations, id }),
      version: FORMAT_VERSION,
    });
  },
});

describeStoreGet({ name: NAME, make: () => open() });

describeChannelLog({ name: NAME, make: () => open() });

describeChannelLimits({ name: NAME, make: (limits) => open(limits) });

describeChannelMigrations({ name: NAME, make: (limits) => open(limits) });

describeChannelSets({ name: NAME, make: (limits) => open(limits) });

describeChannelAdds({ name: NAME, make: (limits) => open(limits) });
