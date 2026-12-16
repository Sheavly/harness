// The old stream (`stream.jsonl`, the file a conversation stored before the channels still has on
// disk) and its schema, mappings and readers live in the format steps' folders, frozen: the stream
// to channels step's folder holds the `stream-form-*` files, and the tree for channels step reads
// the same stream with them. Nothing else reads an old form: no store port serves the stream. The
// runtime's `exports` map does NOT hide the files: `./*.utils`, `./*.constants`, `./*.types` and
// `./*.service` match across folders, so `stream-form-migration.utils`, `stream-form-task.utils`
// and the like are importable deep paths (the `.helper` and `.validator` ones are not). What stops
// an outside import is the `stream-form*` specifier pattern below, in every workspace but the two
// step folders (and the builder they wrap, which takes the entry type).
// The storage's `legacy-effort/` folder is the other old form: the files written before "mode"
// became "effort" (a profile, a conversation index). It stays until the readers of those are made
// current-form only.
// `baseConfig` adds `streamConfinementFor(<workspace>)` to every workspace, so a new one is covered
// with no edit; its files are relative to the workspace, and the list of allowed paths is kept per
// workspace, so the same relative path in another workspace is not exempt.
// The imports use `@typescript-eslint/no-restricted-imports`, not `no-restricted-imports`, and the
// dynamic imports a rule of the `harness` plugin, not `no-restricted-syntax`: the confinements of
// the stored files, replay, the launcher and a reopen set those for their own folders, and a later
// block replaces an earlier one's options for the same rule.
// What it cannot see: a type reached by inference, a specifier built at run time, `require` and
// `createRequire`. `**/testing/**` is exempt by its place, so a file that is not a fake, in a
// `testing/` folder, is exempt too (the file-kind policy requires fakes there).

/** A reader of the old forms, by the path a module is recognised by. */
const LEGACY_FILES = ['stream-form'];
const LEGACY_FOLDERS = ['legacy-effort'];

const LEGACY_MESSAGE =
  'This reads a conversation stored in an old form (the stream before the channels, the files before "mode" became "effort"). Only the format steps read the stream: the readers are frozen in `packages/runtime/src/format-steps/stream-to-channels/` (`stream-form-*`), and the step folders are the one place that may import them. Read a live conversation from its channels (`ConversationStore.channel`), a profile or index through its store. Add a file to the list in `stream-confinement.js` only if it reads something that was stored in an old form.';

/**
 * The one list of forbidden modules: `no-restricted-imports` reads the globs, and the dynamic
 * import rule the specifier pattern made from the same names, so the two cannot drift.
 */
const FORBIDDEN_MODULES = [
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
  // Storage reads the profile and index files by the schemas that take the earlier "mode" names
  // (`legacy-effort/`), and the stores that load them. They go with the readers' move to the
  // current form.
  'packages/storage': [
    'src/legacy-effort/**',
    'src/conversation-store/conversation-index.helper.ts',
    'src/conversation-store/rename-index.helper.ts',
    'src/profile-store/profile-store.service.ts',
  ],
  // The format steps that read the old stream (the folder of the first holds the frozen readers,
  // the second reads the stream with them) and the builder they wrap, which takes the entry type.
  'packages/runtime': [
    'src/migration/pre-channel/**',
    'src/format-steps/stream-to-channels/**',
    'src/format-steps/tree-for-channels/**',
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
    },
  };
}
