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
const PROPERTIES = 'no-restricted-properties';
const DYNAMIC = 'harness/no-old-stream-dynamic-import';
const RUNTIME = 'packages/runtime';
const LIVE_FILE = 'src/sessions/sessions.service.ts';
const eslints = new Map();

/** The ids of the rules `code` breaks, linted with the options the workspace's config has for `file`. */
async function broken(params) {
  const { code, workspace = RUNTIME, file = LIVE_FILE } = params;
  const eslint = eslints.get(workspace) ?? new ESLint({ cwd: path.join(REPO, workspace) });

  eslints.set(workspace, eslint);

  const config = await eslint.calculateConfigForFile(path.join(REPO, workspace, file));
  const rules = Object.fromEntries(
    [IMPORTS, PROPERTIES, DYNAMIC]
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
  // The old stream's type, as a type import, a value import, an import of the schema and a re-export.
  "import type { LegacyStreamEntry } from '@sheavly/core/store/legacy-stream.types';",
  "import { type LegacyStreamEntry } from '@sheavly/core/store/legacy-stream.types';",
  "import { legacyStreamEntrySchema } from '@sheavly/core/store/legacy-stream.validator';",
  "import * as wire from '@sheavly/core/store/legacy-stream.types';",
  "export type { LegacyStreamEntry } from '@sheavly/core/store/legacy-stream.types';",
  "export * from '@sheavly/core/store/legacy-stream.validator';",
  // The same module by a relative path.
  "import type { LegacyStreamEntry } from '../store/legacy-stream.types.js';",
  // What storage keeps to read an old file.
  "import { storedStreamEntrySchema } from '../legacy-effort/legacy-effort.validator.js';",
  "import { parseStoredStreamEntry } from '@sheavly/storage/conversation-store/stored-stream.utils';",
  "import { migrationStreamFrom } from './migration-stream.helper.js';",
  "import { readLegacyStream } from '@sheavly/storage/conversation-store/legacy-stream.helper';",
];
// `no-restricted-imports` does not see these: a dynamic import and an `import('…')` type.
const FORBIDDEN_DYNAMIC = [
  "const wire = await import('@sheavly/core/store/legacy-stream.types');",
  "const wire = await import('@sheavly/core/store/legacy-stream.validator');",
  'const wire = await import(`@sheavly/core/store/legacy-stream.types`);',
  "const wire = import('../store/legacy-stream.types.js');",
  "const read = import('@sheavly/storage/conversation-store/legacy-stream.helper');",
  "const read = import('@sheavly/storage/conversation-store/stored-stream.utils');",
  "const read = import('./migration-stream.helper.js');",
  "const schemas = import('../legacy-effort/legacy-effort.validator.js');",
  "type Entry = import('@sheavly/core/store/legacy-stream.types').LegacyStreamEntry;",
  "type Reader = typeof import('@sheavly/storage/conversation-store/legacy-stream.helper');",
];
const ALLOWED_DYNAMIC = [
  "const channel = await import('@sheavly/protocol/channel/channel.types');",
  "const restored = await import('@sheavly/runtime/sessions/channel-restore.helper');",
  "type Entry = import('@sheavly/protocol/channel/channel.types').ChannelEntry;",
  'const name = await import(moduleName);',
];
const FORBIDDEN_READS = [
  'const entries = store.legacyStream(id).read();',
  'const entries = store.streamForMigration({ id });',
  'const read = this.#store.legacyStream;',
];
const ALLOWED = [
  "import type { ChannelEntry } from '@sheavly/protocol/channel/channel.types';",
  "import { isMainSession } from '@sheavly/protocol/session/session.utils';",
  "import type { StoreError } from '@sheavly/core/errors/store.errors';",
  "import { storedChannelEntrySchema } from '@sheavly/storage/conversation-store/channel-entry.validator';",
  "import type { LegacyStream } from '@sheavly/core/store/store.types';",
  'const entries = store.channel(id).read();',
  "const name = 'legacyStream';",
];

describe('streamConfinement', () => {
  it.each(FORBIDDEN)(
    'refuses an import of the old stream outside its readers: %s',
    async (code) => {
      expect(await broken({ code })).toEqual([IMPORTS]);
    },
  );

  it.each(FORBIDDEN_DYNAMIC)(
    'refuses a dynamic import or an import type of the old stream outside its readers: %s',
    async (code) => {
      expect(await broken({ code })).toEqual([DYNAMIC]);
    },
  );

  it.each(ALLOWED_DYNAMIC)(
    'accepts a dynamic import of what is not the old stream: %s',
    async (code) => {
      expect(await broken({ code })).toEqual([]);
    },
  );

  it.each(FORBIDDEN_READS)(
    'refuses a read of the old stream outside its readers: %s',
    async (code) => {
      expect(await broken({ code })).toEqual([PROPERTIES]);
    },
  );

  it.each(ALLOWED)('accepts what is not the old stream: %s', async (code) => {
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

  it('holds in the folders whose own confinement sets `no-restricted-imports`', async () => {
    const code =
      "import type { LegacyStreamEntry } from '@sheavly/core/store/legacy-stream.types';";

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

  // The host's reopen folder has a property rule of its own, which replaces this one's options for
  // it, so the accessors are repeated there: the combined config the host really applies is read.
  it.each(FORBIDDEN_READS)(
    'refuses the store accessors in the host reopen code, which sets its own property options: %s',
    async (code) => {
      const file = 'src/conversations/stored-reopen.helper.ts';

      expect(await broken({ code, workspace: 'packages/host', file })).toEqual([PROPERTIES]);
      expect(
        await broken({
          code: 'SessionRegistry.readStoredLog(entries);',
          workspace: 'packages/host',
          file,
        }),
      ).toEqual([PROPERTIES]);
    },
  );

  it.each([
    ['apps/sheavly', 'src/connection/connection.helper.ts'],
    ['packages/providers', 'src/http/request.helper.ts'],
  ])(
    'refuses the store accessors in %s %s, whose folder sets its own property options',
    async (workspace, file) => {
      const code = 'const entries = store.legacyStream(id).read();';

      expect(await broken({ code, workspace, file })).toEqual([PROPERTIES]);
    },
  );

  it('refuses a dynamic import where another confinement sets `no-restricted-syntax` too', async () => {
    const code = "const wire = await import('@sheavly/core/store/legacy-stream.types');";

    for (const [workspace, file] of [
      ['apps/terminal', 'src/replay/other.helper.ts'],
      ['apps/sheavly', 'src/service/service.helper.ts'],
      ['apps/sheavly', 'src/connection/connection.helper.ts'],
    ]) {
      expect(await broken({ code, workspace, file }), file).toEqual([DYNAMIC]);
    }
  });

  it('exempts the host files that read the old forms from the reopen rule too, with no double standard', async () => {
    const code = ['store.legacyStream(id);', 'store.streamForMigration({ id });'];
    const workspace = 'packages/host';

    for (const file of [
      'src/conversations/pre-channel-migration.helper.ts',
      'src/conversations/restore-compare.helper.ts',
    ]) {
      expect(await broken({ code, workspace, file }), file).toEqual([]);
    }
  });

  // Each place that reads an old form is named, so a rename or a move that leaves one behind fails
  // here, and a new reader is added on purpose.
  it.each([
    ['packages/core', 'src/store/store.types.ts'],
    ['packages/storage', 'src/legacy-effort/legacy-effort.validator.ts'],
    ['packages/storage', 'src/conversation-store/legacy-stream.helper.ts'],
    ['packages/storage', 'src/conversation-store/migration-stream.helper.ts'],
    ['packages/storage', 'src/conversation-store/stored-stream.utils.ts'],
    ['packages/runtime', 'src/migration/pre-channel/pre-channel-planner.service.ts'],
    ['packages/runtime', 'src/sessions/stored-log.helper.ts'],
    ['packages/runtime', 'src/sessions/channel-restore.helper.ts'],
    ['packages/host', 'src/conversations/pre-channel-migration.helper.ts'],
    ['packages/host', 'src/conversations/restore-compare.helper.ts'],
    ['packages/host', 'src/conversations/restore-compare.utils.ts'],
    ['apps/backend', 'src/restore-compare/compare-stored-restores.helper.ts'],
    ['apps/backend', 'src/format-census/read-only-store.service.ts'],
  ])('lets %s %s read the old forms', async (workspace, file) => {
    const code = [...FORBIDDEN, ...FORBIDDEN_DYNAMIC, ...FORBIDDEN_READS];

    expect(await broken({ code, workspace, file })).toEqual([]);
  });

  it.each([
    ['packages/runtime', 'src/sessions/__tests__/restore-legacy.test.ts'],
    ['packages/runtime', 'src/testing/pre-channel-stream.fake.ts'],
    ['packages/host', 'src/testing/legacy-stream-recording.fake.ts'],
    ['packages/testing', 'src/store/memory-store.fake.ts'],
  ])('leaves the test code of %s free to seed an old stream: %s', async (workspace, file) => {
    const code = [...FORBIDDEN, ...FORBIDDEN_DYNAMIC, ...FORBIDDEN_READS];

    expect(await broken({ code, workspace, file })).toEqual([]);
  });

  it('lets the store port of core import the old stream type, and no other file of core or of the protocol', async () => {
    const code = "import type { LegacyStreamEntry } from '../store/legacy-stream.types.js';";

    expect(
      await broken({ code, workspace: 'packages/core', file: 'src/store/store.types.ts' }),
    ).toEqual([]);

    for (const file of ['src/store/store.utils.ts', 'src/store/history-log.helper.ts']) {
      expect(await broken({ code, workspace: 'packages/core', file }), file).toEqual([IMPORTS]);
    }

    // The protocol no longer holds the old stream: none of its files is a reader.
    expect(
      await broken({
        code,
        workspace: 'packages/protocol',
        file: 'src/contract/contract.utils.ts',
      }),
    ).toEqual([IMPORTS]);
  });

  it('exempts no file of the terminal: its replay and its renderer read no old form', async () => {
    const code = [...FORBIDDEN, ...FORBIDDEN_DYNAMIC];

    for (const file of ['src/replay/replay.helper.ts', 'src/render/render.service.ts']) {
      expect(await broken({ code, workspace: 'apps/terminal', file }), file).not.toEqual([]);
    }
  });

  it('exempts a path only in the workspace it is listed for', async () => {
    const code = "import type { LegacyStreamEntry } from '../store/legacy-stream.types.js';";

    expect(
      await broken({ code, workspace: 'packages/runtime', file: 'src/stream/stream.helper.ts' }),
    ).toEqual([IMPORTS]);
    expect(
      await broken({ code, workspace: 'apps/terminal', file: 'src/store/store.types.ts' }),
    ).toEqual([IMPORTS]);
    expect(
      await broken({ code, workspace: 'apps/backend', file: 'src/replay/replay.helper.ts' }),
    ).toEqual([IMPORTS]);
  });

  it('names only places that exist in the workspace they are listed for, so a move cannot leave a stale exception', () => {
    expect(staleEntries()).toEqual([]);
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
