import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { HARNESS_TYPES_FILE, readHarnessRegistries } from '../harness-registry-types.utils.js';
import { harnessPlugin } from '../plugin.js';
import { repoRuleLinter } from '../testing/coding-rule.fake.js';
import {
  describeRuleIsOnInExtensions,
  EXTENSION_WORKSPACES as workspaces,
  messagesOfText,
  violationsInExtensions,
} from '../testing/extension-rule.fake.js';
import { typescriptRuleTester } from '../testing/rule-tester.fake.js';
import { tempWorkspace } from '../testing/workspace.fake.js';

const RULE = 'harness/extension-no-runtime-registries';
const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');
const SESSIONS = '@sheavly/runtime/sessions/sessions.service';
const TASKS = '@sheavly/runtime/tasks/tasks.service';
const APPROVALS = '@sheavly/runtime/approvals/approvals.service';
const NODES = '@sheavly/runtime/nodes/node-registry.service';
const QUOTA = '@sheavly/runtime/nodes/entry-quota.service';
const HOST_HELPER = '@sheavly/host/host/host.helper';
const SCOPE_TYPES = '@sheavly/extension/run-services/run-services.types';
const IDLE_MODULES = [
  '@sheavly/host/run-services/close-forgettable.helper',
  '@sheavly/host/run-services/never-forget.helper',
  '@sheavly/host/run-services/subtree-of.helper',
  '@sheavly/host/run-services/idle-agents.service',
  '@sheavly/host/run-services/idle-limits.service',
  '@sheavly/host/run-services/idle-sweeper.service',
  '@sheavly/host/run-services/idle-agents.types',
  '@sheavly/host/run-services/idle-agents.constants',
];
const IDLE_VALUE_USES = IDLE_MODULES.flatMap((module) => [
  [`import { policy } from '${module}';`, module],
  [`import { policy } from '${module}.js';`, module],
  [`export { policy } from '${module}';`, module],
  [`export * from '${module}';`, module],
  [`const load = () => import('${module}');`, module],
  [`const policy = require('${module}');`, module],
]);

const HOST_TYPES = `
import type { Provider } from '@sheavly/core/provider/provider.types';
import type { ApprovalRegistry } from '${APPROVALS}';
import type { NodeRegistry } from '${NODES}';
import type { SessionRegistry } from '${SESSIONS}';
import type { TaskRegistry } from '${TASKS}';
export type Harness = { provider: Provider; sessions: SessionRegistry; tasks: TaskRegistry; nodes: NodeRegistry; approvals: ApprovalRegistry };
`;
const root = tempWorkspace({ ...workspaces, [HARNESS_TYPES_FILE]: HOST_TYPES });
const bare = tempWorkspace(workspaces);
const withoutNodes = tempWorkspace({
  ...workspaces,
  [HARNESS_TYPES_FILE]: HOST_TYPES.replace('nodes: NodeRegistry; ', ''),
});
const options = [{ root }];
const at = (file) => path.join(root, file);
const web = at('extensions/web/src/web/web.helper.ts');
const runtime = (module) => ({ messageId: 'runtime', data: { module } });

const VALUE_USES = [
  [`import { SessionRegistry } from '${SESSIONS}';`, SESSIONS],
  [`import { TaskRegistry } from '${TASKS}';`, TASKS],
  [`import { ApprovalRegistry } from '${APPROVALS}';`, APPROVALS],
  [`import { NodeRegistry } from '${NODES}';`, NODES],
  [`export * from '${NODES}.js';`, NODES],
  [`export { NodeRegistry } from '${NODES}';`, NODES],
  [`export { NodeRegistry as Nodes } from '${NODES}';`, NODES],
  [`export * as nodes from '${NODES}';`, NODES],
  [`import * as nodes from '${NODES}';`, NODES],
  [`import nodes = require('${NODES}');`, NODES],
  [`const nodes = require('${NODES}');`, NODES],
  [`import { NodeRegistry } from '@sheavly/runtime/nodes/../nodes/node-registry.service';`, NODES],
  // The registry's entry quota counts every node's entries and bytes: it goes with the registry.
  [`import { EntryQuota } from '${QUOTA}';`, QUOTA],
  [`import { EntryQuota } from '${QUOTA}.js';`, QUOTA],
  [`export { EntryQuota } from '${QUOTA}';`, QUOTA],
  [`export * from '${QUOTA}';`, QUOTA],
  [`const load = () => import('${QUOTA}');`, QUOTA],
  [`const quota = require('${QUOTA}');`, QUOTA],
  [
    "import { EntryQuota } from '../../../../packages/runtime/src/nodes/entry-quota.service.js';",
    QUOTA,
  ],
  [`const load = () => import('${NODES}');`, NODES],
  [
    "import { NodeRegistry } from '../../../../packages/runtime/src/nodes/node-registry.service.js';",
    NODES,
  ],
  [`import { createHarness } from '${HOST_HELPER}';`, HOST_HELPER],
  [`import { createHarness } from '${HOST_HELPER}.js';`, HOST_HELPER],
  [`import * as sessions from '${SESSIONS}';`, SESSIONS],
  [`import '${TASKS}';`, TASKS],
  [`import { type A, B } from '${TASKS}';`, TASKS],
  [`export { TaskRegistry } from '${TASKS}';`, TASKS],
  [`export { type A, B } from '${TASKS}';`, TASKS],
  [`export * from '${SESSIONS}';`, SESSIONS],
  [`export * as all from '${SESSIONS}';`, SESSIONS],
  [`const load = () => import('${APPROVALS}');`, APPROVALS],
  [`const load = () => import(\`${APPROVALS}\`);`, APPROVALS],
  [`const sessions = require('${SESSIONS}');`, SESSIONS],
  [`import sessions = require('${SESSIONS}');`, SESSIONS],
  // The same module spelled another way: a relative path into the workspace, `..` inside a
  // package specifier.
  [
    "import { TaskRegistry } from '../../../../packages/runtime/src/tasks/tasks.service.js';",
    TASKS,
  ],
  ["export * from '../../../base/src/x/../../../runtime/src/sessions/sessions.service';", SESSIONS],
  [`import { TaskRegistry } from '@sheavly/runtime/sessions/../tasks/tasks.service';`, TASKS],
  [`const load = () => import('@sheavly/runtime/./approvals/approvals.service.js');`, APPROVALS],
];
const ALLOWED = [
  `import type { SessionRegistry } from '${SESSIONS}';`,
  `import type { TaskRegistry } from '${TASKS}';`,
  `import type { NodeRegistry } from '${NODES}';`,
  `import type { EntryQuota } from '${QUOTA}';`,
  // What an extension reaches the nodes through: the scope types of its own contract, as a type
  // or as a value import of the module.
  `import type { BackgroundTaskScope } from '${SCOPE_TYPES}';`,
  `import { type BackgroundTaskScope } from '${SCOPE_TYPES}';`,
  `import { BackgroundTaskScope } from '${SCOPE_TYPES}';`,
  `export type { BackgroundTaskScope } from '${SCOPE_TYPES}';`,
  `import type * as All from '${TASKS}';`,
  `import { type SessionRegistry } from '${SESSIONS}';`,
  `import { type A, type B } from '${TASKS}';`,
  `export type { TaskRegistry } from '${TASKS}';`,
  `export { type TaskRegistry } from '${TASKS}';`,
  `export type * from '${SESSIONS}';`,
  `import type { createHarness } from '${HOST_HELPER}';`,
  `import sessions = require('other');`,
  "import { startWork, finiteWork } from '@sheavly/runtime/tasks/work.utils';",
  "import type { WorkDefinition } from '@sheavly/runtime/tasks/work.types';",
  "import { WorkDefinition } from '@sheavly/runtime/tasks/work.types';",
  "import { composeInstructions } from '@sheavly/host/instructions/instructions.helper';",
  "import { a } from './local.helper.js';",
  "import { a } from '../../../../packages/runtime/src/tasks/work.utils.js';",
  "import { a } from '@sheavly/runtime/tasks/../tasks/work.utils';",
  "const other = require('node:path');",
  'const computed = (name) => import(name);',
  'const dynamic = (name) => require(name);',
];

typescriptRuleTester({ sourceType: 'module', ecmaVersion: 'latest' }).run(
  'extension-no-runtime-registries',
  harnessPlugin.rules['extension-no-runtime-registries'],
  {
    valid: [
      ...ALLOWED.map((code) => ({ code, filename: web, options })),
      // The denied modules are the ones the host's `Harness` type imports its registries from, so a
      // type that does not carry the node registry does not deny it: the rule follows the type.
      ...[NODES, QUOTA].map((module) => ({
        code: `import { A } from '${module}';`,
        filename: path.join(withoutNodes, 'extensions/web/src/web/web.helper.ts'),
        options: [{ root: withoutNodes }],
      })),
      // Test and fake files are exempt.
      ...[
        'extensions/web/src/web/__tests__/web.helper.test.ts',
        'extensions/web/src/testing/web.fake.ts',
      ].map((file) => ({
        code: `import { createHarness } from '${HOST_HELPER}';`,
        filename: at(file),
        options,
      })),
      // A type-only import of the policy modules brings no value, like the registries' types.
      ...IDLE_MODULES.map((module) => ({
        code: `import type { IdleAgents } from '${module}';\nexport type { IdleAgents } from '${module}';`,
        filename: web,
        options,
      })),
      // The host and the apps own the idle policy: only extension source is checked.
      ...['packages/host/src/host/host.helper.ts', 'apps/backend/src/m.ts'].map((file) => ({
        code: IDLE_MODULES.map((module) => `import { policy } from '${module}';`).join('\n'),
        filename: at(file),
        options,
      })),
      // Only extension source is checked: a package and an app may hold the registries.
      ...['packages/base/src/b/b.helper.ts', 'apps/cli/src/m.ts'].map((file) => ({
        code: `import { createHarness } from '${HOST_HELPER}';\nimport { TaskRegistry } from '${TASKS}';`,
        filename: at(file),
        options,
      })),
    ],
    invalid: [
      ...[
        ...VALUE_USES,
        ...IDLE_VALUE_USES,
        [
          "import { neverForget } from '../../../../packages/host/src/run-services/never-forget.helper.js';",
          IDLE_MODULES[1],
        ],
      ].map(([code, module]) => ({
        code,
        filename: web,
        options,
        errors: [runtime(module)],
      })),
      // The option set takes no `allow`: there is no exception to name.
      {
        code: `import { a } from '${SESSIONS}';\nexport * from '${TASKS}';`,
        filename: web,
        options,
        errors: [runtime(SESSIONS), runtime(TASKS)],
      },
      // Without a readable `Harness` type there is nothing to check against, and it says so.
      {
        code: 'export const a = 1;',
        filename: path.join(bare, 'extensions/web/src/web/web.helper.ts'),
        options: [{ root: bare }],
        errors: [{ messageId: 'unreadable', data: { file: HARNESS_TYPES_FILE } }],
      },
    ],
  },
);

describe('the rule has no exceptions, over this repo', () => {
  const eslint = repoRuleLinter(RULE);

  it('finds no violation in the source of any extension', async () => {
    expect(await violationsInExtensions({ eslint, rule: RULE })).toEqual([]);
  });

  it('fails a file shaped like a harness builder: a value import of createHarness', async () => {
    const messages = await messagesOfText({
      eslint,
      code: `import { createHarness } from '${HOST_HELPER}';\nexport const harness = createHarness({});`,
      file: 'extensions/coding/src/extension/coding.helper.ts',
    });

    expect(messages.map((message) => message.ruleId)).toEqual([RULE]);
    expect(messages[0]?.message).toContain(HOST_HELPER);
  });

  it("holds the node registry in the set read from this repo's host `Harness` type", () => {
    const { state, registries } = readHarnessRegistries(REPO_ROOT);

    expect(state).toBe('read');
    expect(registries.get('NodeRegistry')).toBe(NODES);
  });

  it.each(IDLE_MODULES)('reports a value import of the idle policy %s', async (module) => {
    const messages = await messagesOfText({
      eslint,
      code: `import { policy } from '${module}';\nexport const used = policy;`,
      file: 'extensions/web/src/web/not-listed.helper.ts',
    });

    expect(messages.map((message) => message.ruleId)).toEqual([RULE]);
    expect(messages[0]?.message).toContain(
      'use the scoped run services instead; the idle policy belongs to the host',
    );
  });

  it('has the node registry, its quota and the idle policy in modules that exist', () => {
    for (const module of [NODES, QUOTA, ...IDLE_MODULES]) {
      const file = module.replace(/^@sheavly\/([^/]+)\//, 'packages/$1/src/');

      expect(existsSync(path.join(REPO_ROOT, `${file}.ts`)), file).toBe(true);
    }
  });

  it.each([
    ['NodeRegistry', NODES],
    ['EntryQuota', QUOTA],
  ])('reports a value import of %s in an extension of this repo', async (name, module) => {
    const messages = await messagesOfText({
      eslint,
      code: `import { ${name} } from '${module}';\nexport const used = ${name};`,
      file: 'extensions/web/src/web/not-listed.helper.ts',
    });

    expect(messages.map((message) => message.ruleId)).toEqual([RULE]);
    expect(messages[0]?.message).toContain(`\`${module}\``);
    expect(messages[0]?.message).toContain('An extension does not value-import');
  });

  it('lets an extension of this repo use the scope types of its contract', async () => {
    const messages = await messagesOfText({
      eslint,
      code: `import type { BackgroundTaskScope } from '${SCOPE_TYPES}';\nexport type Scope = BackgroundTaskScope;`,
      file: 'extensions/web/src/web/not-listed.helper.ts',
    });

    expect(messages).toEqual([]);
  });

  it("denies the node registry too, read from this repo's own host types, not named in the rule", async () => {
    const messages = await messagesOfText({
      eslint,
      code: `import { NodeRegistry } from '${NODES}';\nexport const nodes = new NodeRegistry();`,
      file: 'extensions/web/src/web/not-listed.helper.ts',
    });

    expect(messages.map((message) => message.ruleId)).toEqual([RULE]);
    expect(messages[0]?.message).toContain(NODES);
  });

  it("reports a registry import in any extension file, with this repo's own host types", async () => {
    const messages = await messagesOfText({
      eslint,
      code: `import { TaskRegistry } from '${TASKS}';`,
      file: 'extensions/web/src/web/not-listed.helper.ts',
    });

    expect(messages).toHaveLength(1);
    expect(messages[0]?.message).toContain(TASKS);
  });
});

describeRuleIsOnInExtensions(RULE);
