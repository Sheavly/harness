// The terminal's chat and TUI read the conversation through the transcript feed
// (`RemoteConversation.watchTranscript`); the old stream's own types and helpers (a legacy file
// nothing writes any more) are for the code that migrates one. The terminal app
// spreads `transcriptFeedConfinement` into its config; its files are relative to that app, and
// tests and fakes are held to it too, so a test cannot drive the chat with the old stream.

const MESSAGE =
  'The chat and the TUI read the transcript feed (`RemoteConversation.watchTranscript`), not the old stream: that is a legacy file, and its types are for the code that migrates one.';

/** The old stream's own type and schema, by module. */
const STREAM_MODULES = [
  '@sheavly/core/store/legacy-stream.types',
  '@sheavly/core/store/legacy-stream.validator',
];

// The same holds for views: they reach the terminal through `RemoteConversation.watchViews`, wired
// to the UI runtime by the views feed, never from the client's `watchViews` in a screen. The rule
// (`harness/no-views-watch-import`) is enabled for the whole source, tests and fakes included,
// except the one file that makes that path, so a new folder is covered with no edit. The views
// feed takes the watch as a parameter and does not import it.

/** The one file that imports the client's views watch: the conversation that exposes it. */
const VIEWS_WATCH_IMPORTERS = ['src/client/conversation.service.ts'];

export const viewsFeedConfinement = [
  {
    files: ['src/**/*.{ts,tsx,js,mjs}'],
    rules: { 'harness/no-views-watch-import': 'error' },
  },
  { files: VIEWS_WATCH_IMPORTERS, rules: { 'harness/no-views-watch-import': 'off' } },
];

export const transcriptFeedConfinement = {
  files: ['src/chat/**/*.{ts,tsx,js,mjs}', 'src/tui/**/*.{ts,tsx,js,mjs}'],
  rules: {
    'no-restricted-imports': [
      'error',
      { paths: STREAM_MODULES.map((name) => ({ name, message: MESSAGE })) },
    ],
  },
};
