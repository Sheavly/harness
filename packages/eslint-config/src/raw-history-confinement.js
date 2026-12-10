// A tool or an extension reads a conversation's stored histories only through the `HISTORY` run
// service (`services.find(HISTORY)` in `activate`, grant `history:read`), which the host scopes to
// the calling session's subtree. The raw `HistoryLog`, the `ConversationStore` and `HistoryAccess`
// can read every session of a conversation, so a tool or extension that is handed one, or an
// option such as `logOf: ({ session, main }) => HistoryLog` that returns one, is not confined to
// its own subtree. A type import is exactly how such an option gets typed, so a type-only import
// is refused too.
// `baseConfig` adds `rawHistoryConfinementFor(<workspace>)` to every workspace; it applies only to
// `packages/tools` and each `extensions/*`. The host, the storage, the core, the runtime and the
// apps own or hand out the log and are not confined. Tests, fakes and `testing/` folders are exempt
// by their place.
// The rule is a selector rule of the `harness` plugin (`harness/no-raw-history-access`). It reads
// an import or re-export of one of the three names (aliased, `import type` and `export type … from`
// included), the name in `import('…').T`, in `import x = require()`, and destructured from
// `await import('…')` or `require('…')`, and a property signature, property, method or parameter
// named `logOf`. What it cannot see: a type reached by inference (`ReturnType<…>`), a name reached
// through a namespace import (`import * as t …; t.HistoryLog`), a key built at run time, and a
// raw log passed in through an option under another name typed with something other than these
// three names; review covers those.

import { TEST_CODE } from './stream-confinement.js';

/** The raw handles that read any session's history. */
const RAW_HISTORY_NAMES = '/^(HistoryLog|ConversationStore|HistoryAccess)$/';

const MESSAGE =
  "Read stored histories through the `HISTORY` run service (`services.find(HISTORY)` in `activate`, `@sheavly/extension/run-services/run-services.utils`, grant `history:read`), which is scoped to the calling session's subtree. The raw log (`HistoryLog`), the store (`ConversationStore`), `HistoryAccess` and a `logOf` option that returns a log can read every session, so they belong to the host and the app; a tool or extension never takes one as an option.";

/** The selectors of `harness/no-raw-history-access`, one entry for the message. */
export const RAW_HISTORY_SELECTORS = [
  {
    selector: [
      `ImportSpecifier[imported.name=${RAW_HISTORY_NAMES}]`,
      `ImportSpecifier[imported.value=${RAW_HISTORY_NAMES}]`,
      `ExportNamedDeclaration[source] > ExportSpecifier[local.name=${RAW_HISTORY_NAMES}]`,
      `ExportNamedDeclaration[source] > ExportSpecifier[local.value=${RAW_HISTORY_NAMES}]`,
      `TSImportType[qualifier.name=${RAW_HISTORY_NAMES}]`,
      `TSImportType[qualifier.right.name=${RAW_HISTORY_NAMES}]`,
      `TSImportEqualsDeclaration[id.name=${RAW_HISTORY_NAMES}]`,
      `VariableDeclarator[init.argument.type='ImportExpression'] > ObjectPattern > Property[key.name=${RAW_HISTORY_NAMES}]`,
      `VariableDeclarator[init.callee.name='require'] > ObjectPattern > Property[key.name=${RAW_HISTORY_NAMES}]`,
      `MemberExpression[object.argument.type='ImportExpression'][property.name=${RAW_HISTORY_NAMES}]`,
      `MemberExpression[object.callee.name='require'][property.name=${RAW_HISTORY_NAMES}]`,
      ":matches(TSPropertySignature, TSMethodSignature, Property, PropertyDefinition, MethodDefinition)[key.name='logOf']",
      ":matches(TSPropertySignature, TSMethodSignature, Property, PropertyDefinition, MethodDefinition)[key.value='logOf']",
      ":function > Identifier[name='logOf']",
      ":function > AssignmentPattern > Identifier[name='logOf']",
      ":function > RestElement > Identifier[name='logOf']",
      ":function > TSParameterProperty Identifier[name='logOf']",
    ].join(', '),
    message: MESSAGE,
  },
];

/** Whether the workspace (its folder from the repository root) is a tools or extension workspace. */
export function confinesRawHistory(workspace) {
  return workspace === 'packages/tools' || workspace.startsWith('extensions/');
}

/**
 * The config blocks for the workspace at `workspace` (such as `extensions/coding`): the rule for
 * `packages/tools` and each extension, none for any other workspace. Test code is exempt.
 */
export function rawHistoryConfinementFor(workspace) {
  if (!confinesRawHistory(workspace)) {
    return [];
  }

  return [
    {
      files: ['src/**/*.{ts,tsx}'],
      ignores: TEST_CODE,
      rules: { 'harness/no-raw-history-access': 'error' },
    },
  ];
}
