// A reopened conversation is restored from its tree and agent channels, never by reading the old
// stream (the legacy file a conversation stored before the channels, which nothing writes any
// more): `SessionRegistry.readRestoredLog` does that, and falls back to the old stream itself only
// for a conversation with no tree to restore from. The host's reopen code (`src/conversations`)
// does not call `SessionRegistry.readStoredLog`, which reads the whole old stream, nor import the
// reader from its file (`stored-log.helper`), so the reopen cannot go back to it. The one exception
// is the code that compares the two ways of restoring (`restore-compare.helper.ts`), where the old
// stream is the ground truth. The host workspace spreads `storedLogConfinement` into its config.
// It also refuses the store's `legacyStream` and `streamForMigration`, the same entries as the
// stream confinement, which this folder's property options would otherwise replace.
import { READERS_OF_THE_OLD_FORMS, STREAM_ACCESSOR_RESTRICTIONS } from './stream-confinement.js';

const MESSAGE =
  "Do not read the old stream to reopen a conversation: it is a legacy file, read only by the migration, the restore fallback and the restore comparison. A reopen restores its sessions from the tree and the agent channels: `SessionRegistry.readRestoredLog({ store, id, resumedTree })` does it (and reads the old stream itself only for a conversation that has no tree to restore from). `SessionRegistry.readStoredLog` reads every entry of the old stream and stays for the comparison of the two restores (`restore-compare.helper.ts`) and the old stream's own tests.";

export const storedLogConfinement = {
  files: ['src/conversations/**/*.ts'],
  // The tests compare against the stream on purpose. The files that read the old forms for the
  // stream confinement (the migration helper, the comparison) are the exception here too, so the
  // two rules exempt the same files.
  ignores: ['src/conversations/**/__tests__/**', ...READERS_OF_THE_OLD_FORMS['packages/host']],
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
