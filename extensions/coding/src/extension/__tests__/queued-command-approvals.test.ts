import { describe, expect, it } from 'vitest';
import { runTool } from '@sheavly/core/tool/tool.helper';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { useTempWorkspace } from '@sheavly/workspace/testing/temp-workspace.fake';
import { codingRun } from '../../testing/coding-run.fake.js';
import { testPermissions } from '../../testing/permissions.fake.js';

const temp = useTempWorkspace({ prefix: 'queued-approvals-' });

describe('command approvals through the coding extension', () => {
  it('asks once for lines queued across run_command and start_service when the first is allowed', async () => {
    const coding = codingRun({
      project: temp.root,
      permissions: testPermissions({ mode: 'ask' }, true),
    });
    const run = await coding.activate();
    const { approvals, mainSession } = coding.harness;
    const asked: string[] = [];

    approvals.subscribe((update) => {
      if (update.type !== 'approval_requested') return;
      asked.push(update.request.command);
      approvals.respond({ id: update.request.id, response: { decision: 'allow_session' } });
    });

    const call = (name: 'run_command' | 'start_service', command: string) =>
      runTool({
        tools: [run.tool(name)],
        call: {
          id: callIdSchema.parse(`${name}-call`),
          name,
          input: { description: 'check', command },
        },
        signal: new AbortController().signal,
        session: mainSession,
      });
    const results = await Promise.all([
      call('run_command', 'uname -s'),
      call('start_service', 'uname -r'),
    ]);

    await run.deactivate();

    // One question, for whichever line got there first: the tools of one run share a queue, so
    // the other is checked against the grant that answer gave. With a queue each, both would ask.
    expect(asked).toHaveLength(1);
    expect(['uname -s', 'uname -r']).toContain(asked[0]);
    expect(results.map(({ isError }) => isError)).toEqual([false, false]);
  });
});
