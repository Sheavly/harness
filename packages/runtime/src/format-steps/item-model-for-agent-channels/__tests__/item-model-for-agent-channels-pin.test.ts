import { describeStepFolderPin } from '../../../testing/step-folder.fake.js';

// The step wraps the live agent channel migration, whose output is pinned by the golden output in storage's fixtures.
describeStepFolderPin({
  step: 'item-model-for-agent-channels',
  hash: '0c0e3b2c6c7ecd9c43dc3d6e7c8330a916514701870dd9ba40e1fc52d0a19bd3',
  live: [
    '../../migration/agent-channel-migration.service.js',
    '../../migration/migration.types.js',
    '../../migration/unreadable-record.utils.js',
  ],
});
