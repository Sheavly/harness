// The old stream (`stream.jsonl`, its `LegacyStreamEntry` type and schema, which live in
// `@sheavly/core/store/legacy-stream.*` and are no part of the wire contract) is gone from the live
// path: nothing makes, writes, serves or reads one while a conversation runs. What is left of it is
// read only by the code that reads the OLD forms: the migration of a conversation stored before the
// channels (its stream reader in storage, the planner in the runtime, the host's helper), the
// restore's fallback for a conversation with no tree (`readStoredLog`), the comparison of the two
// restores. Anything else that imports the type, the
// schema or a legacy reader has gone back to producing or consuming a stream.
// `baseConfig` adds `streamConfinementFor(<workspace>)` to every workspace, so a new one is covered
// with no edit; its files are relative to the workspace, and the list of allowed paths is kept per
// workspace, so the same relative path in another workspace is not exempt.
// The imports use `@typescript-eslint/no-restricted-imports`, not `no-restricted-imports`, and the
// dynamic imports a rule of the `harness` plugin, not `no-restricted-syntax`: the confinements of
// the stored files, replay, the transcript feed, the launcher and a reopen set those for their own
// folders, and a later block replaces an earlier one's options for the same rule. The member
// accesses use `no-restricted-properties`, which several folders do set, so they carry the
// accessors as `STREAM_ACCESSOR_RESTRICTIONS` for those blocks to spread in: the reopen code of the
// host, the launcher's `connection` folder and the providers do. The terminal's replay folder does
// not: it has no store, so it reads an accessor only through a name no selector sees.
// What it cannot see: a type reached by inference, an accessor read under another name or from a
// variable, a specifier built at run time, `require` and `createRequire`. `**/testing/**` is exempt
// by its place, so a file that is not a fake, in a `testing/` folder, is exempt too (the file-kind
// policy requires fakes there). `conversation-store.service.ts` is exempt as a whole file because
// the live store must import the legacy readers to serve `legacyStream` and `streamForMigration`:
// a live import added there passes silently, so review reads that file for it.

/** The old stream's type and schema, and a legacy reader, as the paths a module is recognised by. */
const SCHEMA_MODULES = ['store/legacy-stream.types', 'store/legacy-stream.validator'];
const LEGACY_FILES = ['stored-stream.utils', 'migration-stream.', 'legacy-stream.helper'];
const LEGACY_FOLDERS = ['legacy-effort'];

const SCHEMA_MESSAGE =
  'The old stream is gone from the live path: nothing makes, writes or reads a `LegacyStreamEntry` while a conversation runs; the run feed (`RunFeed`) and the channels carry it (`ConversationStore.channel`). Only the code that reads the OLD forms may import the old stream type or schema (`@sheavly/core/store/legacy-stream.*`): the migration (`packages/runtime/src/migration/pre-channel`, the host migration helper), the restore fallback (`readStoredLog`) and the restore comparison. Add a file to that list in `stream-confinement.js` only if it reads a stream that was stored.';
const LEGACY_MESSAGE =
  'This reads a conversation stored in an old form (the stream before the channels, the files before "mode" became "effort"). Only the migration, the restore fallback and the restore comparison read them, and the stores that serve them: read the live conversation from its channels (`ConversationStore.channel`), a profile or index through its store. Add a file to the list in `stream-confinement.js` only if it reads something that was stored in an old form.';
const ACCESSOR_MESSAGE =
  '`legacyStream` and `streamForMigration` read the old stream a conversation stored before the channels. Only the migration, the restore fallback (`readRestoredLog`), the restore comparison and the stores that serve them call them: a live read comes from the channels (`ConversationStore.channel`).';

/**
 * The one list of forbidden modules: `no-restricted-imports` reads the globs, and the dynamic
 * import rule the specifier pattern made from the same names, so the two cannot drift.
 */
const FORBIDDEN_MODULES = [
  { files: SCHEMA_MODULES, folders: [], message: SCHEMA_MESSAGE },
  { files: LEGACY_FILES, folders: LEGACY_FOLDERS, message: LEGACY_MESSAGE },
].map(({ files, folders, message }) => {
  const escaped = (text) => text.replaceAll('.', '\\.').replaceAll('/', '\\u002F');
  const names = [...folders.map((folder) => `${escaped(folder)}\\u002F`), ...files.map(escaped)];

  return {
    group: [...folders.map((folder) => `**/${folder}/**`), ...files.map((file) => `**/${file}*`)],
    specifier: `/(^|\\u002F)(${names.join('|')})/`,
    message,
  };
});

/**
 * The `no-restricted-properties` entries for the store's two readers of the old stream. A folder
 * whose own config sets that rule for files where the accessors stay forbidden spreads them in,
 * because a rule set twice for one file keeps only the later options.
 */
export const STREAM_ACCESSOR_RESTRICTIONS = [
  { property: 'legacyStream', message: ACCESSOR_MESSAGE },
  { property: 'streamForMigration', message: ACCESSOR_MESSAGE },
];

/**
 * The selectors of `harness/no-old-stream-dynamic-import`: `import('…')` with a string literal or
 * a template without expressions, and the `import('…').T` type, of the forbidden modules.
 */
export const OLD_STREAM_DYNAMIC_IMPORTS = FORBIDDEN_MODULES.flatMap(({ specifier, message }) => [
  { selector: `ImportExpression[source.type='Literal'][source.value=${specifier}]`, message },
  {
    selector: `ImportExpression[source.type='TemplateLiteral'][source.expressions.length=0][source.quasis.0.value.cooked=${specifier}]`,
    message,
  },
  { selector: `TSImportType[source.value=${specifier}]`, message },
]);

/**
 * The files that read the old forms, relative to each workspace, and what deletes each. A tests
 * or fakes file is exempt by its place, not listed.
 */
export const READERS_OF_THE_OLD_FORMS = {
  // The store port declares the two readers of the old stream, with the entry type they yield; it
  // goes with them. The schema and type themselves (`store/legacy-stream.*`) import nothing the
  // rule refuses, so they need no entry.
  'packages/core': ['src/store/store.types.ts'],
  // Storage reads the old files in their old forms: the stream for the migration, the profile and
  // index files by the schemas that take the earlier "mode" names. They go with the migration.
  'packages/storage': [
    'src/legacy-effort/**',
    'src/conversation-store/legacy-stream.helper.ts',
    'src/conversation-store/migration-stream.*',
    'src/conversation-store/stored-stream.utils.ts',
    'src/conversation-store/conversation-store.service.ts',
    'src/conversation-store/conversation-index.helper.ts',
    'src/conversation-store/rename-index.helper.ts',
    'src/profile-store/profile-store.service.ts',
    // The decorated store serves both readers of the old stream, as the raw store does.
    'src/conversation-format/upgrading-store.service.ts',
    // The files a format step reaches include the stream and the history for the migration to
    // channels (`ConversationFiles.streamForMigration`).
    'src/conversation-format/conversation-files.helper.ts',
  ],
  // The runtime's migration of a conversation stored before the channels, the restore's fallback
  // for one with no tree, and the one session helper that notes a stored entry's message for it.
  'packages/runtime': [
    'src/migration/pre-channel/**',
    // The format step that runs that migration as the chain's first step reads the stream through
    // the port; it goes with the migration.
    'src/format-steps/stream-to-channels/**',
    // The format step that gives a conversation with channels its tree reads the stream (to see it
    // has an entry, and through `ExistingChannelsTree`) by the port; it goes with the migration.
    'src/format-steps/tree-for-channels/**',
    'src/sessions/stored-log.helper.ts',
    'src/sessions/channel-restore.helper.ts',
    'src/sessions/message-contexts.service.ts',
  ],
  // The host runs the migration and compares the two restores.
  'packages/host': [
    'src/conversations/pre-channel-migration.helper.ts',
    'src/conversations/restore-compare.*',
  ],
  // The backend compares restores of stored conversations, its placed store serves both readers,
  // and the format census's read-only view hands the steps' own checks the readers they ask for.
  'apps/backend': [
    'src/compare-restores.ts',
    'src/restore-compare/**',
    'src/profiles/placed-conversation-store.service.ts',
    'src/format-census/read-only-store.service.ts',
  ],
};

/** Tests, fakes and their folders, which seed and read old streams on purpose. */
export const TEST_CODE = ['**/__tests__/**', '**/*.test.{ts,tsx}', '**/*.fake.ts', '**/testing/**'];

/**
 * The confinement for the workspace at `workspace` (its folder from the repository root, such as
 * `packages/runtime`): its own readers of the old forms and the test code are exempt.
 */
export function streamConfinementFor(workspace) {
  return {
    files: ['src/**/*.{ts,tsx}'],
    ignores: [...(READERS_OF_THE_OLD_FORMS[workspace] ?? []), ...TEST_CODE],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: FORBIDDEN_MODULES.map(({ group, message }) => ({ group, message })),
        },
      ],
      'harness/no-old-stream-dynamic-import': 'error',
      'no-restricted-properties': ['error', ...STREAM_ACCESSOR_RESTRICTIONS],
    },
  };
}
