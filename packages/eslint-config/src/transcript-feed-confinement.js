// The terminal reads the conversation through the transcript feed (`RemoteConversation.watchTranscript`)
// and has no way to reach the old stream: its types and readers live in the format steps' folders
// and are in no package's exports, and the stream confinement (`stream-confinement.js`) refuses
// their paths in every workspace.
// Views reach the terminal through `RemoteConversation.watchViews`, wired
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
