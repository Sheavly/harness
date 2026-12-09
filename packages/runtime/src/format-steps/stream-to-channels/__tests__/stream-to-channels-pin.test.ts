import { describeStepFolderPin } from '../../../testing/step-folder.fake.js';

// The step wraps the live builder, whose output is pinned by the golden output in storage's fixtures.
describeStepFolderPin({
  step: 'stream-to-channels',
  hash: 'b9d42cca296f74fee3fb6ccc1229566ec3720335d0125b838b4299a4b407f20f',
  live: [
    '../../migration/pre-channel/pre-channel-builder.service.js',
    '../../migration/pre-channel/pre-channel-report.types.js',
    '../../migration/pre-channel/pre-channel-skipped.service.js',
  ],
});
