import { beforeAll, describe, expect, it } from 'vitest';
import { viewsFeedConfinement } from '../transcript-feed-confinement.js';
import { lintApp } from '../testing/app-lint.fake.js';

const terminal = lintApp({ app: 'terminal' });

// The program the lints run on is built once, here, so no test's limit pays for it.
beforeAll(() => terminal.warm('src/chat/start.helper.ts'), 180_000);

const WATCH = 'harness/no-views-watch-import';
const WATCH_MODULE = '@sheavly/client/views/watch-views.helper';
/** The only file that imports the client's views watch: the conversation that exposes it. */
const WATCH_IMPORTERS = ['src/client/conversation.service.ts'];
/**
 * Everywhere else in the terminal's source, tests and fakes included, in the folders that set their
 * own restrictions too: the views feed takes the watch as a parameter, so it is refused as well,
 * and so is any other file of the client folder, where a barrel that re-exports the helper
 * (`export * from './watch-views.helper.js'`, one of the imports below) would sit.
 */
const WATCH_REFUSED_FILES = [
  'src/client/views-feed.helper.ts',
  'src/client/__tests__/views-feed.helper.test.ts',
  'src/chat/chat-session.service.ts',
  'src/chat/__tests__/chat-session-run.service.test.ts',
  'src/tui/screen-chat.helper.ts',
  'src/tui/testing/chat-screen.fake.ts',
  'src/react-screen/react-view.service.ts',
  'src/react-screen/views-footer.service.ts',
  'src/follow/follow-screen.service.ts',
  'src/views/text-views.helper.ts',
  'src/render/render.service.ts',
  'src/workbook/run.helper.ts',
  'src/replay/replay.helper.ts',
  'src/client/usage-feed.helper.ts',
  'src/client/__tests__/conversation.service.test.ts',
];
const WATCH_IMPORTS = [
  `import { watchViews } from '${WATCH_MODULE}';\nvoid watchViews;\n`,
  `import { watchViews as follow } from '${WATCH_MODULE}';\nvoid follow;\n`,
  `import * as watching from '${WATCH_MODULE}';\nvoid watching;\n`,
  `export { watchViews } from '${WATCH_MODULE}';\n`,
  `export * from '${WATCH_MODULE}';\n`,
  `const watching = await import('${WATCH_MODULE}');\nvoid watching;\n`,
  "import { watchViews } from './watch-views.helper.js';\nvoid watchViews;\n",
  `import { watchViews } from '${WATCH_MODULE}.ts';\nvoid watchViews;\n`,
  `export * from '${WATCH_MODULE}.ts';\n`,
  "export * from './watch-views.helper.js';\n",
  `const watching = await import(\`${WATCH_MODULE}\`);\nvoid watching;\n`,
  `const watching = await import(\`\${base}/watch-views.helper.js\`);\nvoid watching;\n`,
  `const watching = require('${WATCH_MODULE}');\nvoid watching;\n`,
];

// Views reach a screen through the UI runtime over the views feed: the client's watch is for the
// feed's own file and the conversation that exposes it. The rule is its own `harness/*` rule
// because the chat, the TUI, the client and replay set `no-restricted-imports` for themselves.
describe('the terminal views', () => {
  it('are confined by one block for the whole source, with only the conversation exempt', () => {
    expect(viewsFeedConfinement).toEqual([
      { files: ['src/**/*.{ts,tsx,js,mjs}'], rules: { [WATCH]: 'error' } },
      { files: WATCH_IMPORTERS, rules: { [WATCH]: 'off' } },
    ]);
  });

  it.each(WATCH_IMPORTS)(
    'refuse %s in every file but the conversation, the views feed included',
    async (code) => {
      for (const file of WATCH_REFUSED_FILES) {
        const messages = await terminal.reports({ code, file, rule: WATCH });

        expect(messages, file).toHaveLength(1);
        expect(messages[0].message, file).toContain('RemoteConversation.watchViews');
      }
    },
  );

  it.each(WATCH_IMPORTS)('allow %s in the conversation', async (code) => {
    for (const file of WATCH_IMPORTERS) {
      expect(await terminal.reports({ code, file, rule: WATCH }), file).toHaveLength(0);
    }
  });

  it('let a file import the client`s views types, which the feed and the screens name', async () => {
    const code = [
      "import type { ViewsFrameEvent } from '@sheavly/client/views/views.types';",
      'export type Event = ViewsFrameEvent;',
      '',
    ].join('\n');

    for (const file of WATCH_REFUSED_FILES) {
      expect(await terminal.reports({ code, file, rule: WATCH }), file).toHaveLength(0);
    }
  });

  it('keep the transcript rule where it was: a chat file importing the watch gets this rule only', async () => {
    const code = `import { watchViews } from '${WATCH_MODULE}';\nvoid watchViews;\n`;
    const file = 'src/chat/chat-session.service.ts';

    expect(await terminal.reports({ code, file })).toHaveLength(0);
    expect(await terminal.reports({ code, file, rule: WATCH })).toHaveLength(1);
  });
});
