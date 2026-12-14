import { describeStepFolderPin } from '../../../testing/step-folder.fake.js';

// The step holds a frozen copy of the old notice shape and of what it becomes, and wraps no live code, so it reaches nothing outside its folder.
describeStepFolderPin({
  step: 'history-notice-shapes',
  hash: '1871d54cf67790da2610de473b49b50b9048696fb6d3783756d8d8bfad1216b8',
  live: [],
});
