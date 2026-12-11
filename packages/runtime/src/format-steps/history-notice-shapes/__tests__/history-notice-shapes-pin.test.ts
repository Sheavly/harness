import { describeStepFolderPin } from '../../../testing/step-folder.fake.js';

// The step holds a frozen copy of the old notice shape and of what it becomes, and wraps no live code, so it reaches nothing outside its folder.
describeStepFolderPin({
  step: 'history-notice-shapes',
  hash: 'b0d4e454370c19895f49955e66c6c50ff892cf761271e7db7f80a04d8df658b7',
  live: [],
});
