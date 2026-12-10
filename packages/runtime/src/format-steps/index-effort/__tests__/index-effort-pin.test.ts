import { describeStepFolderPin } from '../../../testing/step-folder.fake.js';

// The step holds frozen copies of both index shapes and wraps no live code, so it reaches nothing outside its folder.
describeStepFolderPin({
  step: 'index-effort',
  hash: 'a7bf9f5b23e5bfc862614bf10e329dda7f5125be99bd23667323c914839a7cdd',
  live: [],
});
