import { describe, expect, it } from 'vitest';
import { channelLogLine, parseCommand } from '../workbook.utils.js';

describe('a line of channels.jsonl', () => {
  it('is the entry as JSON, its keys in the order they have, and one newline', () => {
    const entry = { channel: 'a1', cursor: 'e4', at: 7, type: 'item', note: { b: 1, a: [2] } };

    expect(channelLogLine(entry)).toBe(
      '{"channel":"a1","cursor":"e4","at":7,"type":"item","note":{"b":1,"a":[2]}}\n',
    );
    expect(channelLogLine(entry)).toBe(`${JSON.stringify(entry)}\n`);
  });
});

describe('the workbook command line', () => {
  it('has no command to convert old runs: it is the help', () => {
    expect(parseCommand(['migrate'])).toEqual({ name: 'help' });
  });
});
