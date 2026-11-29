import { entryEventSchema } from '@sheavly/protocol/event/event.validator';
import { describe, expect, it } from 'vitest';
import { describeEvent } from '../workbook.utils.js';

const HOSTILE = 'first\u001b[2J\nsecond\r\nthird\u2028fourth\u202e';
// Any control, format (bidi) or line-separator character: none may reach a line-oriented log raw.
const lineBreaks = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

const call = { id: 'c1', name: HOSTILE, input: { command: HOSTILE } };

describe('describeEvent with model-controlled text', () => {
  it('shows a tool call on one line, without a raw escape or bidi character', () => {
    const line = describeEvent(
      entryEventSchema.parse({ seq: 1, type: 'tool_call_started', call, description: HOSTILE }),
    );

    expect(line).not.toMatch(lineBreaks);
    expect(line).toContain('first\\u001b[2J second third fourth');
  });

  it('shows a text delta on one line, escaped', () => {
    const line = describeEvent(
      entryEventSchema.parse({ seq: 2, type: 'text_delta', text: HOSTILE }),
    );

    expect(line).not.toMatch(lineBreaks);
    expect(line).toContain('"first\\u001b[2J second third fourth');
  });

  it('shows a result on one line, with its tool name escaped', () => {
    const line = describeEvent(
      entryEventSchema.parse({
        seq: 3,
        type: 'tool_result',
        call,
        description: 'd',
        message: { role: 'tool', toolCallId: 'c1', content: HOSTILE, isError: true },
        durationMs: 1,
      }),
    );

    expect(line).not.toMatch(lineBreaks);
    expect(line).toContain('✗');
  });

  it('leaves a normal tool call and delta as they were', () => {
    const started = entryEventSchema.parse({
      seq: 1,
      type: 'tool_call_started',
      call: { id: 'c1', name: 'run_command', input: { command: 'ls' } },
      description: 'List files',
    });
    const delta = entryEventSchema.parse({ seq: 2, type: 'text_delta', text: 'Hello there' });

    expect(describeEvent(started)).toBe(
      '#   1 tool_call_started  run_command · List files · {"command":"ls"}',
    );
    expect(describeEvent(delta)).toBe('#   2 text_delta  "Hello there"');
  });
});
