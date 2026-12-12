// The raw `FileConversationStore` (`@sheavly/storage`, `conversation-store/conversation-store.service`)
// is private to the format chain: application code gets a conversation store from
// `openConversationStore`, which makes each conversation current (its `format.json` version, the
// steps in `FORMAT_STEPS`) before any read or write and refuses one stored in a newer form. A
// module that built the raw store itself would read and write conversations that were never
// checked or upgraded, which is the bug the chain exists to remove.
// `baseConfig` adds `rawStoreConfinementFor(<workspace>)` to every workspace, so a new one is
// covered with no edit; its files are relative to the workspace, and the allow-list is kept per
// workspace, so the same relative path in another workspace is not exempt. Tests, fakes and
// `testing/` folders are exempt by their place: they build a raw store on purpose, to seed a
// conversation as an earlier release left it.
// The rule is a selector rule of the `harness` plugin (`harness/no-raw-conversation-store`), so
// it has its own options and no other confinement's block replaces them. It reads an import, a
// re-export, a dynamic import with a literal or a template, the `import('…').T` type, an
// `import x = require('…')` and a `require('…')` call with a string literal, by the module's path
// or package subpath, `.js` or not. What it cannot see: a type reached by inference, a specifier
// built at run time, and `createRequire`.

import { TEST_CODE } from './stream-confinement.js';

/** The raw store's module as a specifier ends: `…/conversation-store.service`, with or without `.js`. */
const RAW_STORE_MODULE = '/(^|\\u002F)conversation-store\\.service(\\.js)?$/';

const MESSAGE =
  'Obtain a conversation store with `openConversationStore` (`@sheavly/storage/conversation-format/open-conversation-store.helper`); the raw `FileConversationStore` is private to the format chain. The opened store makes each conversation current (its `format.json` version and the steps of the chain) before any read or write, and refuses one stored in a newer form; a raw store skips that. Its type is `UpgradingConversationStore` (`conversation-format/upgrading-store.service`). A file that must build the raw store (the restore comparison, until it is deleted) is listed in `RAW_STORE_USERS` in `raw-store-confinement.js`, with the reason.';

/** The selectors of `harness/no-raw-conversation-store`, one entry for the message. */
export const RAW_STORE_SELECTORS = [
  {
    selector: [
      `:matches(ImportDeclaration, ExportNamedDeclaration, ExportAllDeclaration, ImportExpression)[source.value=${RAW_STORE_MODULE}]`,
      `ImportExpression[source.type='TemplateLiteral'][source.expressions.length=0][source.quasis.0.value.cooked=${RAW_STORE_MODULE}]`,
      `TSImportType[source.value=${RAW_STORE_MODULE}]`,
      `TSImportEqualsDeclaration[moduleReference.expression.value=${RAW_STORE_MODULE}]`,
      `CallExpression[callee.name='require'][arguments.0.value=${RAW_STORE_MODULE}]`,
    ].join(', '),
    message: MESSAGE,
  },
];

/**
 * The files that may use the raw store, relative to each workspace, and why. A tests or fakes file
 * is exempt by its place, not listed.
 */
export const RAW_STORE_USERS = {
  // The format chain makes the raw store and decorates it; nothing else in storage may. The store's
  // own folder builds its parts from one another, and the attachment and output stores name the
  // class in their documentation only.
  'packages/storage': ['src/conversation-format/**', 'src/conversation-store/**'],
  // The restore comparison counts the reads of the raw store to prove a restore reads no more than
  // it must, which a decorated store would only blur; it goes with the comparison. The format
  // census asks the steps' own checks about a conversation as it is stored, through a view that
  // throws on every write (`read-only-store.service.ts`), which a decorated store would upgrade
  // first and so hide what it is there to count.
  'apps/backend': ['src/restore-compare/**', 'src/format-census/read-only-store.service.ts'],
};

/**
 * The confinement for the workspace at `workspace` (its folder from the repository root, such as
 * `apps/backend`): its own users of the raw store and the test code are exempt.
 */
export function rawStoreConfinementFor(workspace) {
  return {
    files: ['src/**/*.{ts,tsx}'],
    ignores: [...(RAW_STORE_USERS[workspace] ?? []), ...TEST_CODE],
    rules: { 'harness/no-raw-conversation-store': 'error' },
  };
}
