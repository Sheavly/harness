import { typescriptRuleTester } from '../testing/rule-tester.fake.js';
import { harnessPlugin } from '../plugin.js';

const tester = typescriptRuleTester({ ecmaVersion: 'latest', sourceType: 'module' });

tester.run('no-views-watch-import', harnessPlugin.rules['no-views-watch-import'], {
  valid: [
    "import type { ViewsFrameEvent } from '@sheavly/client/views/views.types';",
    "import { watchTranscript } from './transcript-feed.helper.js';",
    "import { viewFeedOf } from './views-feed.helper.js';",
    "import { watchViews } from './watch-views-list.helper.js';",
    "import { x } from '@sheavly/client/views/watch-views.utils';",
    "const name = 'watch-views.helper';",
    "const watching = await import('./watch-views.helper.json');",
    "const watching = require('./watch-views.utils.ts');",
    'const watching = await import(`./${name}-views.helper`);',
    'const watching = await import(`./${name}`);',
    "const watching = load('./watch-views.helper.js');",
  ],
  invalid: [
    "import { watchViews } from '@sheavly/client/views/watch-views.helper';",
    "import { watchViews as follow } from '@sheavly/client/views/watch-views.helper';",
    "import * as watching from '@sheavly/client/views/watch-views.helper';",
    "import watching from '@sheavly/client/views/watch-views.helper';",
    "import type { WatchViewsParams } from '@sheavly/client/views/watch-views.helper';",
    "import { watchViews } from '../client/watch-views.helper.js';",
    "export { watchViews } from '@sheavly/client/views/watch-views.helper';",
    "export * from '@sheavly/client/views/watch-views.helper';",
    "const watching = await import('@sheavly/client/views/watch-views.helper');",
    "import { watchViews } from '../client/watch-views.helper.ts';",
    "import { watchViews } from '../client/watch-views.helper.mts';",
    "import { watchViews } from '../client/watch-views.helper.cjs';",
    "export * from './watch-views.helper.ts';",
    "export * from './watch-views.helper';",
    "export { watchViews } from './watch-views.helper.js';",
    "const watching = await import('./watch-views.helper.ts');",
  ].map((code) => ({ code, errors: [{ messageId: 'm0' }] })),
});

// `require('…')` and a template literal in `import(…)` or `require(…)` that ends in the module's name.
tester.run(
  'no-views-watch-import: require and template paths',
  harnessPlugin.rules['no-views-watch-import'],
  {
    valid: [],
    invalid: [
      ["const watching = require('@sheavly/client/views/watch-views.helper');", 'm1'],
      ["const watching = require('../client/watch-views.helper.js');", 'm1'],
      ["const watching = require('../client/watch-views.helper.cts');", 'm1'],
      ['const watching = await import(`@sheavly/client/views/watch-views.helper`);', 'm2'],
      ['const watching = await import(`../client/watch-views.helper.ts`);', 'm2'],
      ['const watching = await import(`${base}/watch-views.helper`);', 'm2'],
      ['const watching = await import(`${base}/watch-views.helper.js`);', 'm2'],
      ['const watching = require(`../client/watch-views.helper`);', 'm2'],
    ].map(([code, messageId]) => ({ code, errors: [{ messageId }] })),
  },
);
