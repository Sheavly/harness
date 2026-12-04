import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MAX_ATTACHMENTS_PER_MESSAGE } from '@sheavly/protocol/attachment/attachment.constants';
import { echoTool as echo } from '../../testing/echo-tool.fake.js';
import { PNG_1X1_BASE64 } from '../../testing/images.constants.js';
import { runTool } from '../tool.helper.js';
import { defineTool } from '../tool.utils.js';
import type { ToolArtifact } from '@sheavly/protocol/event/event.types';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';

const signal = new AbortController().signal;
const callId = callIdSchema.parse('1');

describe('runTool', () => {
  it('strips the call description before the tool runs', async () => {
    const result = await runTool({
      tools: [echo],
      call: { id: callId, name: 'echo', input: { description: 'echoing hi', text: 'hi' } },
      signal,
    });

    expect(result).toMatchObject({ isError: false, content: '{"text":"hi"}' });
  });

  it('requires the call description; a missing one goes back to the model as an error', async () => {
    const result = await runTool({
      tools: [echo],
      call: { id: callId, name: 'echo', input: { text: 'hi' } },
      signal,
    });

    expect(result).toMatchObject({ isError: true });
    expect(result.content).toContain('Invalid input for echo');
    expect(result.content).toContain('description');
  });

  it('answers an unknown tool with an error result, without throwing', async () => {
    const result = await runTool({
      tools: [echo],
      call: { id: callId, name: 'nope', input: {} },
      signal,
    });

    expect(result).toMatchObject({ isError: true, content: 'Unknown tool: nope' });
  });
});

describe('runTool: attachments', () => {
  const call = { id: callId, name: 'shot', input: { description: 'taking a screenshot' } };
  const png = { mediaType: 'image/png', data: PNG_1X1_BASE64 } as const;
  const csv = { mediaType: 'text/csv', name: 'a.csv', data: 'YSxi' } as const;
  const tool = (attachments: readonly unknown[]) =>
    defineTool({
      name: 'shot',
      description: '',
      inputSchema: z.object({}),
      // The cast lets a test hand back a file the type would refuse.
      execute: async () => ({
        content: 'Took a screenshot',
        attachments: attachments as (typeof png)[],
      }),
    });

  it('are carried with their bytes beside the message, which holds none yet', async () => {
    const result = await runTool({ tools: [tool([png, csv])], call, signal });

    expect(result).toMatchObject({
      isError: false,
      content: 'Took a screenshot',
      attachments: [png, csv],
    });
    expect(result).toMatchObject({ role: 'tool', toolCallId: '1' });
  });

  it('are left out when there are none', async () => {
    expect(await runTool({ tools: [tool([])], call, signal })).not.toHaveProperty('attachments');
  });

  it('fail the call when one is malformed, instead of reaching the store', async () => {
    const bad = [
      { ...png, mediaType: 'IMAGE/PNG' },
      { ...png, data: 'not base64!' },
      { ...png, name: '../secret' },
    ];

    for (const attachment of bad) {
      const result = await runTool({ tools: [tool([attachment])], call, signal });

      expect(result.isError).toBe(true);
      expect(result.content).toContain('returned an invalid attachment');
      expect(result).not.toHaveProperty('attachments');
    }
  });

  it('fail the call when there are more than a message may carry', async () => {
    const result = await runTool({
      tools: [tool(Array.from({ length: MAX_ATTACHMENTS_PER_MESSAGE + 1 }, () => png))],
      call,
      signal,
    });

    expect(result.isError).toBe(true);
  });

  it('keep their bytes out of the error that names a bad one', async () => {
    const bytes = 'U0VDUkVUQllURVM=';
    const result = await runTool({
      tools: [tool([{ mediaType: 'IMAGE/PNG', data: bytes }])],
      call,
      signal,
    });

    expect(result.isError).toBe(true);
    expect(result.content).not.toContain(bytes);
  });

  it('keep the text and artifacts of a tool that returns none', async () => {
    const withArtifacts = defineTool({
      name: 'shot',
      description: '',
      inputSchema: z.object({}),
      execute: async () => ({ content: 'ok', artifacts: [{ kind: 'note' }] }),
    });

    expect(await runTool({ tools: [withArtifacts], call, signal })).toMatchObject({
      content: 'ok',
      artifacts: [{ kind: 'note' }],
    });
  });
});

describe('runTool: artifacts', () => {
  const call = { id: callId, name: 'parse', input: { description: 'parsing' } };
  const tool = (artifacts?: ToolArtifact[]) =>
    defineTool({
      name: 'parse',
      description: '',
      inputSchema: z.object({}),
      execute: async () => ({ content: 'Parsed 2 rows', ...(artifacts && { artifacts }) }),
    });

  it("are passed on as the tool returned them, apart from the history message's fields", async () => {
    const artifacts = [{ kind: 'table', columns: ['a', 'b'], rows: 2 }];
    const result = await runTool({ tools: [tool(artifacts)], call, signal });

    expect(result).toMatchObject({
      role: 'tool',
      toolCallId: '1',
      content: 'Parsed 2 rows',
      isError: false,
      artifacts,
    });
  });

  it('are left out when there are none', async () => {
    expect(await runTool({ tools: [tool()], call, signal })).not.toHaveProperty('artifacts');
    expect(await runTool({ tools: [tool([])], call, signal })).not.toHaveProperty('artifacts');
  });
});
