import { existsSync } from 'node:fs';
import path from 'node:path';
import { ESLint, Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import { harnessPlugin } from '../plugin.js';
import { RAW_STORE_USERS, rawStoreConfinementFor } from '../raw-store-confinement.js';
import { TEST_CODE } from '../stream-confinement.js';

const REPO = path.resolve(import.meta.dirname, '../../../..');
const RULE = 'harness/no-raw-conversation-store';
const BACKEND = 'apps/backend';
const LIVE_FILE = 'src/profiles/profiles.service.ts';

/** Whether the workspace's real config turns the rule on for `file` (a path inside the workspace). */
async function applies(params) {
  const root = path.join(REPO, params.workspace);
  const config = await new ESLint({ cwd: root }).calculateConfigForFile(
    path.join(root, params.file),
  );

  return config?.rules[RULE]?.[0] === 2;
}

/** The allow-list entries (as `workspace/entry`) whose folder, or file, is gone from disk. */
function staleEntries() {
  const listed = Object.entries(RAW_STORE_USERS).flatMap(([workspace, entries]) =>
    entries.map((entry) => ({ workspace, entry })),
  );

  return listed
    .filter(({ workspace, entry }) => {
      const [literal] = entry.split('*');

      return !existsSync(path.join(REPO, workspace, literal));
    })
    .map(({ workspace, entry }) => `${workspace}/${entry}`);
}

/** The messages of the rule on `code`, linted as the rule is configured (no workspace needed). */
function reported(code) {
  return new Linter()
    .verify(
      code,
      [
        {
          files: ['**/*.ts'],
          languageOptions: {
            parser: tseslint.parser,
            parserOptions: { projectService: false, tsconfigRootDir: REPO },
            sourceType: 'module',
          },
          plugins: { harness: harnessPlugin },
          rules: { [RULE]: 'error' },
        },
      ],
      'file.ts',
    )
    .map(({ ruleId, message }) => ({ ruleId, message }));
}

const FORBIDDEN = [
  "import { FileConversationStore } from '@sheavly/storage/conversation-store/conversation-store.service';",
  "import type { FileConversationStore } from '@sheavly/storage/conversation-store/conversation-store.service';",
  "import { type FileConversationStore } from '@sheavly/storage/conversation-store/conversation-store.service';",
  "import * as raw from '@sheavly/storage/conversation-store/conversation-store.service';",
  "import { FileConversationStore } from '../conversation-store/conversation-store.service.js';",
  "import { FileConversationStore } from './conversation-store.service';",
  "export { FileConversationStore } from '@sheavly/storage/conversation-store/conversation-store.service';",
  "export * from '@sheavly/storage/conversation-store/conversation-store.service';",
];
const FORBIDDEN_DYNAMIC = [
  "const raw = await import('@sheavly/storage/conversation-store/conversation-store.service');",
  'const raw = await import(`@sheavly/storage/conversation-store/conversation-store.service`);',
  "type Raw = import('@sheavly/storage/conversation-store/conversation-store.service').FileConversationStore;",
  "import raw = require('@sheavly/storage/conversation-store/conversation-store.service');",
  "const raw = require('../conversation-store/conversation-store.service.js');",
];
const ALLOWED = [
  "import { openConversationStore } from '@sheavly/storage/conversation-format/open-conversation-store.helper';",
  "import type { UpgradingConversationStore } from '@sheavly/storage/conversation-format/upgrading-store.service';",
  "import type { ConversationStore } from '@sheavly/core/store/store.types';",
  "import { PlacedConversationStore } from './placed-conversation-store.service.js';",
  "import { ProfileStore } from '@sheavly/storage/profile-store/profile-store.service';",
  "import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';",
  'const name = await import(moduleName);',
  "const other = require('./other.service.js');",
  "import other = require('./other.service');",
];

describe('harness/no-raw-conversation-store', () => {
  it.each([...FORBIDDEN, ...FORBIDDEN_DYNAMIC])(
    'refuses the raw file store, whatever the form of the import: %s',
    (code) => {
      const found = reported(code);

      expect(found.map(({ ruleId }) => ruleId)).toEqual([RULE]);
      expect(found[0]?.message).toContain('`openConversationStore`');
      expect(found[0]?.message).toContain('private to the format chain');
    },
  );

  it.each(ALLOWED)('lets through what is not the raw store: %s', (code) => {
    expect(reported(code)).toEqual([]);
  });
});

describe('where the rule applies', () => {
  it.each([
    [BACKEND, LIVE_FILE],
    [BACKEND, 'src/profiles/placed-conversation-store.service.ts'],
    ['packages/storage', 'src/profile-registry/open-profile.service.ts'],
    ['packages/storage', 'src/attachment-store/attachment-store.service.ts'],
    ['packages/host', 'src/conversations/conversations.service.ts'],
    ['packages/runtime', 'src/sessions/sessions.service.ts'],
    ['apps/terminal', 'src/replay/replay.helper.ts'],
  ])('is on for application code: %s %s', async (workspace, file) => {
    expect(await applies({ workspace, file })).toBe(true);
  });

  it.each([
    ['packages/storage', 'src/conversation-format/open-conversation-store.helper.ts'],
    ['packages/storage', 'src/conversation-store/conversation-channels.service.ts'],
    [BACKEND, 'src/restore-compare/read-counting-store.service.ts'],
  ])('is off for the files that must build the raw store: %s %s', async (workspace, file) => {
    expect(await applies({ workspace, file })).toBe(false);
  });

  it.each([
    [BACKEND, 'src/profiles/__tests__/placed-channels.test.ts'],
    [BACKEND, 'src/testing/pre-channel-conversation.fake.ts'],
    ['packages/storage', 'src/testing/open-store.fake.ts'],
    ['packages/storage', 'src/profile-registry/__tests__/open-profile.service.test.ts'],
  ])(
    'is off for tests and fakes, which seed a raw store on purpose: %s %s',
    async (workspace, file) => {
      expect(await applies({ workspace, file })).toBe(false);
    },
  );
});

describe('the allow-list of the raw store', () => {
  it('names nothing that is gone', () => {
    expect(staleEntries()).toEqual([]);
  });

  it('exempts tests and fakes by their place, whatever the workspace lists', () => {
    expect(rawStoreConfinementFor('packages/runtime').ignores).toEqual(
      expect.arrayContaining(TEST_CODE),
    );
    expect(rawStoreConfinementFor(BACKEND).ignores).toEqual(
      expect.arrayContaining(['src/restore-compare/**', ...TEST_CODE]),
    );
  });

  it('is the same relative path in another workspace, which is not exempt', async () => {
    expect(await applies({ workspace: 'packages/host', file: 'src/restore-compare/x.ts' })).toBe(
      true,
    );
  });
});
