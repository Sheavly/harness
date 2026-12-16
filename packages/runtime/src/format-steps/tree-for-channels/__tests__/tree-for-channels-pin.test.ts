import { describeStepFolderPin } from '../../../testing/step-folder.fake.js';

// The step wraps the live tree builder, whose output is pinned by the golden output in storage's fixtures.
describeStepFolderPin({
  step: 'tree-for-channels',
  hash: '61b6b3330c7bb211c8aacb2c9ebbea608ddc044eb885f40d9a11ff4215b62bb3',
  live: [
    '../../migration/pre-channel/pre-channel-existing.service.js',
    '../../migration/pre-channel/pre-channel-existing.types.js',
    '../stream-to-channels/stream-form-lines.helper.js',
  ],
});
