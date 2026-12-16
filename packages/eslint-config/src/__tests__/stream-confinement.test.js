import { existsSync } from 'node:fs';
import path from 'node:path';
import { ESLint, Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import { harnessPlugin } from '../plugin.js';
import {
  READERS_OF_THE_OLD_FORMS,
  streamConfinementFor,
  TEST_CODE,
} from '../stream-confinement.js';

const REPO = path.resolve(import.meta.dirname, '../../../..');
const IMPORTS = '@typescript-eslint/no-restricted-imports';
const DYNAMIC = 'harness/no-old-stream-dynamic-import';
const RUNTIME = 'packages/runtime';
const LIVE_FILE = 'src/sessions/sessions.service.ts';
const STEP = '../format-steps/stream-to-channels';
const eslints = new Map();

/** The ids of the rules `code` breaks, linted with the options the workspace's config has for `file`. */
async function broken(params) {
  const { code, workspace = RUNTIME, file = LIVE_FILE } = params;
  const eslint = eslints.get(workspace) ?? new ESLint({ cwd: path.join(REPO, workspace) });

  eslints.set(workspace, eslint);

  const config = await eslint.calculateConfigForFile(path.join(REPO, workspace, file));
  const rules = Object.fromEntries(
    [IMPORTS, DYNAMIC]
      .map((rule) => [rule, config?.rules[rule]])
      .filter(([, entry]) => Array.isArray(entry) && entry[0] === 2),
  );
  const linter = new Linter();

  // One snippet at a time, so two imports of one name are not a redeclaration.
  return [code].flat().flatMap((snippet) =>
    linter
      .verify(
        snippet,
        [
          {
            files: ['**/*.ts'],
            languageOptions: {
              parser: tseslint.parser,
              parserOptions: { projectService: false, tsconfigRootDir: REPO },
              sourceType: 'module',
            },
            plugins: { '@typescript-eslint': tseslint.plugin, harness: harnessPlugin },
            rules,
          },
        ],
        'file.ts',
      )
      .map(({ ruleId, message }) => ruleId ?? message),
  );
}

/** Whether a listed path, up to the folder of its first `*`, exists in the workspace it is listed for. */
function existsIn(params) {
  const { workspace, entry } = params;
  const stable = entry.includes('*') ? path.dirname(entry.replace(/\*.*$/, 'x')) : entry;

  return existsSync(path.join(REPO, workspace, stable));
}

/** The listed paths that name nothing in the workspace they are listed for. */
function staleEntries() {
  return Object.entries(READERS_OF_THE_OLD_FORMS).flatMap(([workspace, entries]) =>
    entries
      .filter((entry) => !existsIn({ workspace, entry }))
      .map((entry) => `${workspace}/${entry}`),
  );
}

const FORBIDDEN = [
  // The old stream's type, schema, mappings and readers, as the files the step folder keeps them in.
  `import type { LegacyStreamEntry } from '${STEP}/stream-form.types.js';`,
  `import { type LegacyStreamEntry } from '${STEP}/stream-form.types.js';`,
  `import { legacyStreamEntrySchema } from '${STEP}/stream-form-entry.validator.js';`,
  `import { storedStreamEntrySchema } from '${STEP}/stream-form-stored.validator.js';`,
  `import * as readers from '${STEP}/stream-form-lines.helper.js';`,
  `import { readStoredLog } from '${STEP}/stream-form-stored-log.helper.js';`,
  `import { userMessageRecords } from '${STEP}/stream-form-history.helper.js';`,
  `export type { LegacyStreamEntry } from '${STEP}/stream-form.types.js';`,
  `export * from '${STEP}/stream-form-entry.validator.js';`,
  // The other old form, the files written before "mode" became "effort".
  "import { storedConversationIndexSchema } from '../legacy-effort/legacy-effort.validator.js';",
  "import { readLegacyProfile } from '@sheavly/storage/legacy-effort/legacy-effort.utils';",
];
// `no-restricted-imports` does not see these: a dynamic import and an `import('…')` type.
const FORBIDDEN_DYNAMIC = [
  `const wire = await import('${STEP}/stream-form.types.js');`,
  `const wire = await import('${STEP}/stream-form-entry.validator.js');`,
  `const wire = await import(\`${STEP}/stream-form.types.js\`);`,
  `const read = import('${STEP}/stream-form-lines.helper.js');`,
  `const read = import('./stream-form-stored-log.helper.js');`,
  "const schemas = import('../legacy-effort/legacy-effort.validator.js');",
  `type Entry = import('${STEP}/stream-form.types.js').LegacyStreamEntry;`,
  `type Reader = typeof import('${STEP}/stream-form-lines.helper.js');`,
];
const ALLOWED_DYNAMIC = [
  "const channel = await import('@sheavly/protocol/channel/channel.types');",
  "const restored = await import('@sheavly/runtime/sessions/channel-restore.helper');",
  "type Entry = import('@sheavly/protocol/channel/channel.types').ChannelEntry;",
  'const name = await import(moduleName);',
];
const ALLOWED = [
  "import type { ChannelEntry } from '@sheavly/protocol/channel/channel.types';",
  "import { isMainSession } from '@sheavly/protocol/session/session.utils';",
  "import type { StoreError } from '@sheavly/core/errors/store.errors';",
  "import { storedChannelEntrySchema } from '@sheavly/storage/conversation-store/channel-entry.validator';",
  "import { streamStats } from './stream-statistics.utils.js';",
  'const entries = store.channel(id).read();',
];

describe('streamConfinement', () => {
  it.each(FORBIDDEN)('refuses an import of an old form outside its readers: %s', async (code) => {
    expect(await broken({ code })).toEqual([IMPORTS]);
  });

  it.each(FORBIDDEN_DYNAMIC)(
    'refuses a dynamic import or an import type of an old form outside its readers: %s',
    async (code) => {
      expect(await broken({ code })).toEqual([DYNAMIC]);
    },
  );

  it.each(ALLOWED_DYNAMIC)(
    'accepts a dynamic import of what is not an old form: %s',
    async (code) => {
      expect(await broken({ code })).toEqual([]);
    },
  );

  it.each(ALLOWED)('accepts what is not an old form: %s', async (code) => {
    expect(await broken({ code })).toEqual([]);
  });

  it('holds in a front end and in another package, not only in the runtime', async () => {
    const [code] = FORBIDDEN;

    expect(
      await broken({ code, workspace: 'apps/backend', file: 'src/api/api.helper.ts' }),
    ).toEqual([IMPORTS]);
    expect(
      await broken({ code, workspace: 'packages/host', file: 'src/host/host.helper.ts' }),
    ).toEqual([IMPORTS]);
    expect(
      await broken({ code, workspace: 'apps/terminal', file: 'src/chat/chat.helper.ts' }),
    ).toEqual([IMPORTS]);
  });

  it.each([
    "import { readLegacyStreamEntry } from '@sheavly/runtime/format-steps/stream-to-channels/stream-form-effort.utils';",
    "import { LEGACY_HISTORY_FILE } from '@sheavly/runtime/format-steps/stream-to-channels/stream-form.constants';",
    "import type { LegacyStreamEntry } from '@sheavly/runtime/format-steps/stream-to-channels/stream-form.types';",
    "import { migrationLineOf } from '@sheavly/runtime/format-steps/stream-to-channels/stream-form-migration.utils';",
  ])(
    'refuses an importable deep path of the step folder from the host, the exports map being no barrier: %s',
    async (code) => {
      expect(
        await broken({ code, workspace: 'packages/host', file: 'src/host/host.helper.ts' }),
      ).toEqual([IMPORTS]);
    },
  );

  it('holds in the folders whose own confinement sets `no-restricted-imports`', async () => {
    const [code] = FORBIDDEN;

    expect(
      await broken({
        code,
        workspace: 'packages/storage',
        file: 'src/conversation-store/channel-file.service.ts',
      }),
    ).toEqual([IMPORTS]);
    expect(
      await broken({
        code,
        workspace: 'packages/host',
        file: 'src/conversations/stored-conversation.helper.ts',
      }),
    ).toEqual([IMPORTS]);
  });

  it('refuses a dynamic import where another confinement sets `no-restricted-syntax` too', async () => {
    const [code] = FORBIDDEN_DYNAMIC;

    for (const [workspace, file] of [
      ['apps/terminal', 'src/replay/other.helper.ts'],
      ['apps/sheavly', 'src/service/service.helper.ts'],
      ['apps/sheavly', 'src/connection/connection.helper.ts'],
    ]) {
      expect(await broken({ code, workspace, file }), file).toEqual([DYNAMIC]);
    }
  });

  // Each place that reads an old form is named, so a rename or a move that leaves one behind fails
  // here, and a new reader is added on purpose.
  it.each([
    ['packages/storage', 'src/legacy-effort/legacy-effort.validator.ts'],
    ['packages/storage', 'src/conversation-store/conversation-index.helper.ts'],
    ['packages/runtime', 'src/migration/pre-channel/pre-channel-planner.service.ts'],
    ['packages/runtime', 'src/format-steps/stream-to-channels/stream-to-channels-step.service.ts'],
    ['packages/runtime', 'src/format-steps/tree-for-channels/tree-for-channels-step.service.ts'],
  ])('lets %s %s read the old forms', async (workspace, file) => {
    const code = [...FORBIDDEN, ...FORBIDDEN_DYNAMIC];

    expect(await broken({ code, workspace, file })).toEqual([]);
  });

  it('lets no other format step read the old stream: only the two that move it are listed', async () => {
    for (const step of ['index-effort', 'item-model-for-agent-channels', 'history-notice-shapes']) {
      const file = `src/format-steps/${step}/${step}-step.service.ts`;

      expect(await broken({ code: FORBIDDEN, workspace: RUNTIME, file }), file).toEqual(
        FORBIDDEN.map(() => IMPORTS),
      );
    }
  });

  it.each([
    [
      'packages/runtime',
      'src/format-steps/stream-to-channels/__tests__/stream-form-history.test.ts',
    ],
    ['packages/runtime', 'src/testing/pre-channel-stream.fake.ts'],
    ['packages/host', 'src/testing/legacy-stream-recording.fake.ts'],
    ['packages/storage', 'src/testing/legacy-stream.fake.ts'],
  ])('leaves the test code of %s free to seed an old stream: %s', async (workspace, file) => {
    const code = [...FORBIDDEN, ...FORBIDDEN_DYNAMIC];

    expect(await broken({ code, workspace, file })).toEqual([]);
  });

  it('exempts no file of the terminal: its replay and its renderer read no old form', async () => {
    const code = [...FORBIDDEN, ...FORBIDDEN_DYNAMIC];

    for (const file of ['src/replay/replay.helper.ts', 'src/render/render.service.ts']) {
      expect(await broken({ code, workspace: 'apps/terminal', file }), file).not.toEqual([]);
    }
  });

  it('exempts a path only in the workspace it is listed for', async () => {
    const [code] = FORBIDDEN;

    expect(
      await broken({ code, workspace: 'packages/runtime', file: 'src/stream/stream.helper.ts' }),
    ).toEqual([IMPORTS]);
    expect(
      await broken({
        code,
        workspace: 'apps/terminal',
        file: 'src/format-steps/stream-to-channels/x.service.ts',
      }),
    ).toEqual([IMPORTS]);
    expect(
      await broken({
        code,
        workspace: 'packages/storage',
        file: 'src/format-steps/stream-to-channels/x.service.ts',
      }),
    ).toEqual([IMPORTS]);
  });

  it('names only places that exist in the workspace they are listed for, so a move cannot leave a stale exception', () => {
    expect(staleEntries()).toEqual([]);
  });

  it('lists nothing for a workspace that reads no old form, core, the host and the backend included', () => {
    expect(Object.keys(READERS_OF_THE_OLD_FORMS).toSorted()).toEqual([
      'packages/runtime',
      'packages/storage',
    ]);
  });

  it('exempts tests and fakes by their place, without listing them', () => {
    expect(TEST_CODE).toEqual(
      expect.arrayContaining(['**/__tests__/**', '**/*.fake.ts', '**/testing/**']),
    );
    expect(streamConfinementFor('packages/runtime').ignores).toEqual(
      expect.arrayContaining(TEST_CODE),
    );
  });
});
