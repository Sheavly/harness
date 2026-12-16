import { describeChannelAdds } from '@sheavly/testing/store/channel-add-contract.fake';
import { describeChannelLog } from '@sheavly/testing/store/channel-contract.fake';
import { describeChannelLimits } from '@sheavly/testing/store/channel-limits-contract.fake';
import { describeChannelMigrations } from '@sheavly/testing/store/channel-migration-contract.fake';
import { describeChannelSets } from '@sheavly/testing/store/channel-set-contract.fake';
import { describeStoreGet } from '@sheavly/testing/store/store-get-contract.fake';
import { describeConversationStore } from '@sheavly/testing/store/store-contract.fake';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FileConversationStore } from '../conversation-store.service.js';

const temp = useTempFolder('file-conversations-');

describeConversationStore({
  name: 'FileConversationStore',
  make: () => new FileConversationStore({ folder: temp.path(), onProblem: () => undefined }),
});

describeStoreGet({
  name: 'FileConversationStore',
  make: () => new FileConversationStore({ folder: temp.path(), onProblem: () => undefined }),
});

describeChannelLog({
  name: 'FileConversationStore',
  make: () => new FileConversationStore({ folder: temp.path(), onProblem: () => undefined }),
});

describeChannelLimits({
  name: 'FileConversationStore',
  make: (limits) =>
    new FileConversationStore({ folder: temp.path(), onProblem: () => undefined, limits }),
});

describeChannelMigrations({
  name: 'FileConversationStore',
  make: (limits) =>
    new FileConversationStore({ folder: temp.path(), onProblem: () => undefined, limits }),
});

describeChannelSets({
  name: 'FileConversationStore',
  make: (limits) =>
    new FileConversationStore({ folder: temp.path(), onProblem: () => undefined, limits }),
});

describeChannelAdds({
  name: 'FileConversationStore',
  make: (limits) =>
    new FileConversationStore({ folder: temp.path(), onProblem: () => undefined, limits }),
});
