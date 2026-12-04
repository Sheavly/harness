// A reopened conversation is restored from its tree and agent channels, never by reading its
// stream: `SessionRegistry.readRestoredLog` does that, and falls back to the stream itself only for
// a conversation with no tree to restore from. The host's reopen code (`src/conversations`) does
// not call `SessionRegistry.readStoredLog`, which reads the whole stream, nor import the reader
// from its file (`stored-log.helper`), so the reopen cannot go back to it. The one exception is the code that compares the two ways of restoring
// (`restore-compare.helper.ts`), where the stream is the ground truth. The host workspace spreads
// `storedLogConfinement` into its config.

const MESSAGE =
  "Do not read the stream to reopen a conversation. A reopen restores its sessions from the tree and the agent channels: `SessionRegistry.readRestoredLog({ store, id, resumedTree })` does it (and reads the stream itself only for a conversation that has no tree to restore from). `SessionRegistry.readStoredLog` reads every entry of the stream and stays for the comparison of the two restores (`restore-compare.helper.ts`) and the stream's own tests.";

export const storedLogConfinement = {
  files: ['src/conversations/**/*.ts'],
  // The tests compare against the stream on purpose, and the comparison helper is the exception.
  ignores: ['src/conversations/**/__tests__/**', 'src/conversations/restore-compare.helper.ts'],
  rules: {
    'no-restricted-properties': [
      'error',
      { object: 'SessionRegistry', property: 'readStoredLog', message: MESSAGE },
    ],
    // The reader itself, imported straight from its file, is the same stream read by another name.
    'no-restricted-imports': [
      'error',
      { paths: [{ name: '@sheavly/runtime/sessions/stored-log.helper', message: MESSAGE }] },
    ],
  },
};
