import { describe, expect, it } from 'vitest';
import { typescriptRuleTester } from '../testing/rule-tester.fake.js';
import { ruleIsErrorOn } from '../testing/coding-rule.fake.js';
import { harnessPlugin } from '../plugin.js';

const RULE_NAME = 'tool-schema-node-ids';
const tester = typescriptRuleTester({ ecmaVersion: 'latest', sourceType: 'module' });

const field = (name) => `const input = z.object({ ${name}: z.string() });`;

tester.run(RULE_NAME, harnessPlugin.rules[RULE_NAME], {
  valid: [
    'const input = z.object({ id: nodeIdSchema.describe(prompts.id) });',
    'const input = z.object({ ids: z.array(nodeIdSchema).min(1) });',
    // A handler's output may carry a task id: only a schema's fields are checked.
    'const out = { taskId: task.id, sessionId: session.id };',
    'const input = z.object({ nested: z.object({ id: nodeIdSchema }) });',
    'const input = z.strictObject({ id: nodeIdSchema });',
    'const input = z.looseObject({ id: nodeIdSchema });',
    'const input = base.extend({ id: nodeIdSchema });',
    'const input = base.merge(z.object({ id: nodeIdSchema }));',
    // `task` is the sub-agent's free text, so it is not a forbidden key.
    'const input = z.object({ task: z.string().min(1) });',
    // A nested object literal that is not an argument of a schema call.
    'const input = z.object({ id: nodeIdSchema }); const meta = { nested: { taskId: 1 } };',
    // Known gaps, left to review (see rules.md): a field built outside `z.object`.
    'const shape = { taskId: z.string() }; const input = z.object(shape);',
    'const input = z.object({ id: z.string() });',
  ],
  invalid: [
    { code: 'const id = taskIdSchema.parse(raw);', errors: [{ messageId: 'm0' }] },
    {
      code: 'const input = z.object({ id: sessionIdSchema.optional() });',
      errors: [{ messageId: 'm0' }],
    },
    { code: field('taskId'), errors: [{ messageId: 'm1' }] },
    { code: field('task_id'), errors: [{ messageId: 'm1' }] },
    { code: field('sessionId'), errors: [{ messageId: 'm1' }] },
    { code: field('session_id'), errors: [{ messageId: 'm1' }] },
    { code: field("'task_id'"), errors: [{ messageId: 'm1' }] },
    { code: field('session'), errors: [{ messageId: 'm1' }] },
    {
      code: 'const input = z.strictObject({ taskId: z.string() });',
      errors: [{ messageId: 'm1' }],
    },
    {
      code: 'const input = z.looseObject({ sessionId: z.string() });',
      errors: [{ messageId: 'm1' }],
    },
    {
      code: 'const input = base.extend({ task_id: z.string() });',
      errors: [{ messageId: 'm1' }],
    },
    {
      code: 'const input = base.merge(z.object({ session_id: z.string() }));',
      errors: [{ messageId: 'm1' }],
    },
  ],
});

const on = (params) => ruleIsErrorOn({ rule: `harness/${RULE_NAME}`, ...params });

describe('tool-schema-node-ids in the workspaces', () => {
  it('is on for the tools package, so a tool takes a node id', async () => {
    const folder = 'packages/tools';

    for (const file of ['src/nodes/nodes.tool.ts', 'src/sub-agent/sub-agent.tool.ts']) {
      expect(await on({ folder, file }), file).toBe(true);
    }
  });

  it('is on for an extension tool file', async () => {
    const file = 'src/run-command/run-command.tool.ts';

    expect(await on({ folder: 'extensions/coding', file })).toBe(true);
    expect(
      await on({ folder: 'extensions/attachments', file: 'src/attach-file/attach-file.tool.ts' }),
    ).toBe(true);
  });

  it('is off for the history tools, which take the session id search hits show', async () => {
    expect(await on({ folder: 'packages/tools', file: 'src/history/history.tool.ts' })).toBe(false);
  });

  it('is off in tests and in files that are not tools', async () => {
    const folder = 'packages/tools';

    for (const file of ['src/tasks/__tests__/x.tool.ts', 'src/history/history.utils.ts']) {
      expect(await on({ folder, file }), file).toBe(false);
    }
  });
});
