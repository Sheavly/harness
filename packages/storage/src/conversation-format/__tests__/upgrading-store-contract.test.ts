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
  seedStream: ({ id, entries }) =>
    seedLegacyStream({
      conversations: path.join(temp.path(), 'conversations'),
      id,
      lines: entries,
    }),
});

describeStoreGet({ name: NAME, make: () => open() });

describeChannelLog({ name: NAME, make: () => open() });

describeChannelLimits({ name: NAME, make: (limits) => open(limits) });

describeChannelMigrations({ name: NAME, make: (limits) => open(limits) });

describeChannelSets({ name: NAME, make: (limits) => open(limits) });

describeChannelAdds({ name: NAME, make: (limits) => open(limits) });
