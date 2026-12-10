import { describe, expect, it } from 'vitest';
import { confinesRawHistory, rawHistoryConfinementFor } from '../raw-history-confinement.js';
import { TEST_CODE } from '../stream-confinement.js';
import { reportedBy, ruleApplies } from '../testing/ts-rule-lint.fake.js';

const RULE = 'harness/no-raw-history-access';

/** Whether the workspace's real config turns the rule on for `file` (a path inside the workspace). */
const applies = (params) => ruleApplies({ ...params, rule: RULE });

/** The messages of the rule on `code`, linted as the rule is configured (no workspace needed). */
const reported = (code) => reportedBy({ rule: RULE, code });

const FORBIDDEN_IMPORTS = [
  "import { HistoryLog } from '@sheavly/core/store/store.types';",
  "import type { HistoryLog } from '@sheavly/core/store/store.types';",
  "import { type HistoryLog } from '@sheavly/core/store/store.types';",
  "import { ConversationStore } from '@sheavly/core/store/store.types';",
  "import type { ConversationStore } from '@sheavly/core/store/store.types';",
  "import { HistoryAccess } from '@sheavly/host/run-services/run-services.types';",
  "import type { HistoryAccess } from '@sheavly/host/run-services/run-services.types';",
  "import { HistoryLog as Log } from '../elsewhere.js';",
  "export type { HistoryLog } from '@sheavly/core/store/store.types';",
  "export { ConversationStore } from '@sheavly/core/store/store.types';",
];
const FORBIDDEN_DYNAMIC = [
  "const { HistoryLog } = await import('@sheavly/core/store/store.types');",
  "const { HistoryAccess } = require('@sheavly/host/run-services/run-services.types');",
  "const log = (await import('@sheavly/core/store/store.types')).HistoryLog;",
  "type Log = import('@sheavly/core/store/store.types').HistoryLog;",
  "type Store = import('@sheavly/core/store/store.types').ConversationStore;",
  "type Log = typeof import('@sheavly/core/store/store.types').HistoryLog;",
  "import HistoryAccess = require('@sheavly/host/run-services/run-services.types');",
];
const FORBIDDEN_LOG_OF = [
  'type Options = { logOf: (params: { session: string }) => unknown };',
  'interface Options { logOf(params: { session: string }): unknown }',
  'const options = { logOf: (params) => params };',
  'const options = { logOf };',
  'function create({ logOf }: Options) { return logOf; }',
  'const create = ({ logOf }) => logOf;',
  'function create(logOf) { return logOf; }',
  'function create(logOf = defaultLog) { return logOf; }',
  'class Tool { logOf = undefined; }',
  "type Options = { 'logOf': unknown };",
  'function create(...logOf) { return logOf; }',
  'class Tool { constructor(private readonly logOf: unknown) {} }',
];
const ALLOWED = [
  "import type { HistoryReader } from '@sheavly/extension/run-services/run-services.types';",
  "import { HISTORY } from '@sheavly/extension/run-services/run-services.utils';",
  'type Options = { history: HistoryReader };',
  'function create(options: { history: HistoryReader }) { return options.history; }',
  "import { HistoryEntry } from '@sheavly/core/store/store.types';",
  "export type { HistoryEntry } from '@sheavly/core/store/store.types';",
  'const { history } = await import(moduleName);',
  'const logs = { logOfSession: 1 };',
  'type Log = import(moduleName).Other;',
];

describe('harness/no-raw-history-access', () => {
  it.each([...FORBIDDEN_IMPORTS, ...FORBIDDEN_DYNAMIC, ...FORBIDDEN_LOG_OF])(
    'refuses a raw history handle, whatever its form: %s',
    (code) => {
      const found = reported(code);

      expect(found.length).toBeGreaterThan(0);
      expect(found.every(({ ruleId }) => ruleId === RULE)).toBe(true);
      expect(found[0]?.message).toContain('`HISTORY` run service');
      expect(found[0]?.message).toContain('`history:read`');
      expect(found[0]?.message).toContain('calling session');
    },
  );

  it.each(ALLOWED)('lets through what is not a raw history handle: %s', (code) => {
    expect(reported(code)).toEqual([]);
  });

  // What the rule cannot see, pinned so it is a known limit and not a surprise: review covers it.
  it('does not see a handle reached through a namespace import, which review covers', () => {
    const code =
      "import * as store from '@sheavly/core/store/store.types'; type Log = store.HistoryLog;";

    expect(reported(code)).toEqual([]);
  });
});

describe('where the rule applies', () => {
  it.each([
    ['packages/tools', 'src/history/search-history.tool.ts'],
    ['packages/tools', 'src/sub-agent/sub-agent-resumes.service.ts'],
    ['extensions/coding', 'src/coding.extension.ts'],
    ['extensions/agents', 'src/agents.extension.ts'],
    ['extensions/web', 'src/web.extension.ts'],
  ])('is on for tool and extension source: %s %s', async (workspace, file) => {
    expect(await applies({ workspace, file })).toBe(true);
  });

  it.each([
    ['packages/tools', 'src/testing/registry-history.fake.ts'],
    ['packages/tools', 'src/history/__tests__/search-history.test.ts'],
    ['packages/tools', 'src/history/search-history.test.ts'],
    ['extensions/coding', 'src/testing/history.fake.ts'],
    ['extensions/agents', 'src/__tests__/agents.test.ts'],
  ])('is off for tests, fakes and testing folders: %s %s', async (workspace, file) => {
    expect(await applies({ workspace, file })).toBe(false);
  });

  it.each([
    ['packages/host', 'src/run-services/history.service.ts'],
    ['packages/storage', 'src/conversation-store/conversation-channels.service.ts'],
    ['packages/core', 'src/store/store.types.ts'],
    ['packages/runtime', 'src/sessions/sessions.service.ts'],
    ['apps/backend', 'src/profiles/profiles.service.ts'],
  ])('is off for a workspace that owns the log or the store: %s %s', async (workspace, file) => {
    expect(await applies({ workspace, file })).toBe(false);
  });
});

describe('the workspaces the rule confines', () => {
  it('is packages/tools and every extension, and no other workspace', () => {
    expect(confinesRawHistory('packages/tools')).toBe(true);
    expect(confinesRawHistory('extensions/anything')).toBe(true);
    expect(confinesRawHistory('packages/host')).toBe(false);
    expect(confinesRawHistory('packages/core')).toBe(false);
    expect(confinesRawHistory('apps/backend')).toBe(false);
    expect(rawHistoryConfinementFor('packages/host')).toEqual([]);
  });

  it('exempts tests and fakes by their place', () => {
    expect(rawHistoryConfinementFor('packages/tools')[0]?.ignores).toEqual(
      expect.arrayContaining(TEST_CODE),
    );
  });
});
