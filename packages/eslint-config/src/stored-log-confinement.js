// A reopened conversation is restored from its tree and agent channels, never by reading the old
// stream (the legacy file a conversation stored before the channels, which nothing writes any
// more): `SessionRegistry.readRestoredLog` does that, and gives a conversation with no tree to
// restore from an empty log. The host's reopen code (`src/conversations`) does not call
// `SessionRegistry.readStoredLog`, which reads the whole old stream, nor import the reader from
// its file (`stored-log.helper`), so the reopen cannot go back to it. The host workspace spreads
// `storedLogConfinement` into its config.
// It also refuses the store's `legacyStream` and `streamForMigration`, the same entries as the
// stream confinement, which this folder's property options would otherwise replace.
import { STREAM_ACCESSOR_RESTRICTIONS } from './stream-confinement.js';

const MESSAGE =
  "Do not read the old stream to reopen a conversation: it is a legacy file, read only by the migration. A reopen restores its sessions from the tree and the agent channels: `SessionRegistry.readRestoredLog({ store, id, resumedTree })` does it (a conversation with no tree to restore from comes back with no sessions). `SessionRegistry.readStoredLog` reads every entry of the old stream and stays for the migration's steps and the old stream's own tests.";

export const storedLogConfinement = {
  files: ['src/conversations/**/*.ts'],
  // The tests read the stream on purpose.
  ignores: ['src/conversations/**/__tests__/**'],
  rules: {
    // This block replaces the stream confinement's property options for this folder, so it repeats
    // the accessors: a reopen reads the old stream through neither of them.
    'no-restricted-properties': [
      'error',
      { object: 'SessionRegistry', property: 'readStoredLog', message: MESSAGE },
      ...STREAM_ACCESSOR_RESTRICTIONS,
    ],
    // The reader itself, imported straight from its file, is the same stream read by another name.
    'no-restricted-imports': [
      'error',
      { paths: [{ name: '@sheavly/runtime/sessions/stored-log.helper', message: MESSAGE }] },
    ],
  },
};
