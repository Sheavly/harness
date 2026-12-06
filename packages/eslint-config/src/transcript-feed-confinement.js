// The terminal's chat and TUI read the conversation through the transcript feed
// (`RemoteConversation.watchTranscript`); the old stream's own types and helpers (a legacy file
// nothing writes any more) are for the replay of a conversation stored as one. The terminal app
// spreads `transcriptFeedConfinement` into its config; its files are relative to that app, and
// tests and fakes are held to it too, so a test cannot drive the chat with the old stream.

const MESSAGE =
  'The chat and the TUI read the transcript feed (`RemoteConversation.watchTranscript`), not the old stream: that is a legacy file, and its types are for the replay of a conversation stored as one.';

/** The old stream's own type and schema, by module. */
const STREAM_MODULES = [
  '@sheavly/core/store/legacy-stream.types',
  '@sheavly/core/store/legacy-stream.validator',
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
