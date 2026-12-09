import { describeStepFolderPin } from '../../../testing/step-folder.fake.js';

// The step wraps the live tree builder, whose output is pinned by the golden output in storage's fixtures.
describeStepFolderPin({
  step: 'tree-for-channels',
  hash: 'cb11e4c2658a586f90d05180acfb8f9291023eb02b9051e1bd832b1ab8bba4b0',
  live: [
    '../../migration/pre-channel/pre-channel-existing.service.js',
    '../../migration/pre-channel/pre-channel-existing.types.js',
  ],
});
