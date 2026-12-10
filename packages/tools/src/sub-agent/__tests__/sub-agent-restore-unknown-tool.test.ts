import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { runTool } from '@sheavly/core/tool/tool.helper';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { calledToolNames } from '../sub-agent-restore.helper.js';

const readFile = defineTool({
  name: 'read_file',
  description: 'reads',
  inputSchema: z.object({}),
  execute: async () => 'ok',
});

/** The history of one call run through core's own tool execution, with the reply it really gives. */
async function historyOfCall(name: string): Promise<HistoryMessage[]> {
  const call = { id: callIdSchema.parse('c1'), name, input: {} };
  const result = await runTool({
    tools: [readFile],
    call,
    signal: new AbortController().signal,
  });

  return [
    { role: 'assistant', content: '', toolCalls: [call], at: 1 },
    {
      role: 'tool',
      toolCallId: result.toolCallId,
      content: result.content,
      isError: result.isError,
      at: 2,
    },
  ];
}

describe('the names a restored sub-agent history called', () => {
  it('leave out a name the real tool runner answered as unknown, so a change to its wording fails here', async () => {
    const history = await historyOfCall('made_up');

    expect(history[1]).toMatchObject({ role: 'tool', isError: true });
    expect([...calledToolNames(history)]).toEqual([]);
  });

  it('keep a name the real tool runner ran', async () => {
    expect([...calledToolNames(await historyOfCall('read_file'))]).toEqual(['read_file']);
  });
});
