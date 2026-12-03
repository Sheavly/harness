import { describe, expect, it } from 'vitest';
import type { AttachedSource } from '@sheavly/client/attach/attach.types';
import {
  agentEvent,
  agentEventOmitted,
  agentItem,
  agentOpened,
  agentRunStarted,
  commandClosed,
  outputText,
  treeEntry,
} from '@sheavly/client/testing/frames.fake';
import { channelEntrySchema } from '@sheavly/protocol/channel/channel.validator';
import { treeChannelEntrySchema } from '@sheavly/protocol/tree/tree.validator';
import { PROMPT_MESSAGE } from '../../chat/testing/prompt-answers.fake.js';
import { itemIdOf } from '../../testing/item-feed.fake.js';
import { evidenceOfEntry } from '../evidence.utils.js';

const tool = (more: object) => ({
  kind: 'tool_call',
  id: itemIdOf(1),
  callId: 'call_1',
  name: 'read_file',
  description: 'Read a.ts',
  turn: 0,
  input: { path: 'a.ts' },
  reason: 'completed',
  ...more,
});

const itemEntry = (item: object): AttachedSource =>
  channelEntrySchema.parse(agentItem({ name: 'a1', n: 1, item }));

const evidence = (entry: AttachedSource) => evidenceOfEntry({ entry, seq: 7 });

describe('evidence of a captured entry', () => {
  it('gives a call and its result as the events the stream told for them, numbered from seq', () => {
    const artifacts = [{ kind: 'file_read', path: 'a.ts' }];
    const result = { content: 'text', isError: true, durationMs: 9, artifacts };

    expect(evidence(itemEntry(tool({ result })))).toEqual([
      {
        seq: 7,
        type: 'tool_call_started',
        call: { id: 'call_1', name: 'read_file', input: { path: 'a.ts' } },
        description: 'Read a.ts',
      },
      {
        seq: 8,
        type: 'tool_result',
        call: { id: 'call_1', name: 'read_file', input: { path: 'a.ts' } },
        description: 'Read a.ts',
        message: { role: 'tool', toolCallId: 'call_1', content: 'text', isError: true },
        durationMs: 9,
        artifacts,
      },
    ]);
  });

  it('gives the task a call launched, with the node it made', () => {
    const task = {
      info: {
        id: 't1',
        callId: 'call_1',
        command: 'make',
        description: 'build',
        kind: 'task',
        status: 'running',
        startedAt: 1,
        output: '',
      },
      nodeId: 'c3',
      durationMs: 2,
    };
    const [started, running] = evidence(itemEntry(tool({ task })));

    expect(started?.type).toBe('tool_call_started');
    expect(running).toMatchObject({ seq: 8, type: 'task_running', nodeId: 'c3', durationMs: 2 });
    expect(running).toMatchObject({ task: { id: 't1', status: 'running' } });
  });

  it('names a call by its item when the provider sent no id', () => {
    const { callId: _callId, ...withoutId } = tool({
      result: { content: 'x', isError: false, durationMs: 1 },
    });

    expect(evidence(itemEntry(withoutId))[0]).toMatchObject({ call: { id: itemIdOf(1) } });
  });

  it('settles a call whose result was left out as an empty result marked omitted', () => {
    const events = evidence(itemEntry(tool({ omitted: { result: 90_000 } })));

    expect(events[1]).toMatchObject({
      type: 'tool_result',
      message: { content: '', isError: false },
      durationMs: 0,
      omitted: true,
    });
  });

  it('does not mark a result that was kept, nor a call whose input alone was left out', () => {
    const result = { content: 'text', isError: false, durationMs: 9 };
    const kept = evidence(itemEntry(tool({ result })))[1];
    const { input: _input, ...withoutInput } = tool({ result, omitted: { input: 90_000 } });
    const inputLost = evidence(itemEntry(withoutInput))[1];

    expect(kept).not.toHaveProperty('omitted');
    expect(inputLost).not.toHaveProperty('omitted');
  });

  it('gives nothing for a reply or reasoning, which the conversation’s messages say', () => {
    const reply = { kind: 'message', id: itemIdOf(2), text: 'Hi', reason: 'completed' };
    const reasoning = { kind: 'reasoning', id: itemIdOf(3), omitted: 5, reason: 'completed' };

    expect(evidence(itemEntry(reply))).toEqual([]);
    expect(evidence(itemEntry(reasoning))).toEqual([]);
  });

  it('gives an event the channel stores as it is, under the number it is given', () => {
    const event = { seq: 40, type: 'context_added', hook: 'notes', content: 'x' };
    const entry = channelEntrySchema.parse(agentEvent({ name: 'a1', n: 1, event }));

    expect(evidence(entry)).toEqual([{ ...event, seq: 7 }]);
  });

  it('gives the conversation’s notices from the tree channel', () => {
    const notice = (type: string, fields: object) =>
      treeChannelEntrySchema.parse(treeEntry({ n: 3, type, fields }));
    const extension = {
      extension: 'acme',
      kind: 'acme.deploy',
      version: 1,
      data: {},
      text: 'Deployed',
    };

    expect(evidence(notice('storage_failed', { error: 'disk full' }))).toEqual([
      { seq: 7, type: 'storage_failed', error: 'disk full' },
    ]);
    expect(evidence(notice('extension_event', extension))).toEqual([
      { seq: 7, type: 'extension_event', ...extension },
    ]);
    expect(
      evidence(notice('prompt_started', { text: 'hi', messageId: PROMPT_MESSAGE, queued: [] })),
    ).toEqual([]);
  });

  it('gives nothing for an entry that is not what a check reads', () => {
    const entries = [
      agentOpened('a1'),
      agentRunStarted({ name: 'a1', n: 1, cause: 'prompt', messageId: PROMPT_MESSAGE, text: 'hi' }),
      agentEventOmitted({ name: 'a1', n: 2, eventType: 'tool_result', seq: 3, size: 70_000 }),
      outputText({ name: 'c3', offset: 0, text: 'out' }),
      commandClosed({ name: 'c3', bytes: 3 }),
    ].map((frame) => channelEntrySchema.parse(frame));

    for (const entry of entries) expect(evidence(entry)).toEqual([]);
  });
});
