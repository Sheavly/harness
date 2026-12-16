import { describeStepFolderPin } from '../../../testing/step-folder.fake.js';

// The step wraps the live builder, whose output is pinned by the golden output in storage's fixtures.
// The readers of the old stream are in this folder; the registry state holders and the stored log
// type that `readStoredLog` fills are the live sessions' own.
describeStepFolderPin({
  step: 'stream-to-channels',
  hash: 'ea3a0a30406d06ea34b7b33870ddee82f2e3272070802f1f085e1dc809d44958',
  live: [
    '../../migration/pre-channel/pre-channel-builder.service.js',
    '../../migration/pre-channel/pre-channel-report.types.js',
    '../../migration/pre-channel/pre-channel-skipped.service.js',
    '../../sessions/last-tokens.service.js',
    '../../sessions/message-contexts.service.js',
    '../../sessions/sessions.types.js',
  ],
  schemas: [
    '@sheavly/core/validation/validation.validator',
    '@sheavly/protocol/approval/approval.validator',
    '@sheavly/protocol/event/event.validator',
    '@sheavly/protocol/history/history.validator',
    '@sheavly/protocol/message/message.validator',
    '@sheavly/protocol/model/model.validator',
    '@sheavly/protocol/queue/queue.validator',
    '@sheavly/protocol/session/session.validator',
    '@sheavly/protocol/task/task.validator',
    '@sheavly/protocol/time/time.validator',
  ],
});
