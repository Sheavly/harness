import { describe, expect, it } from 'vitest';
import { ReplayOptionError } from '../../errors/replay.errors.js';
import { parseReplayArgs } from '../replay-args.utils.js';

describe('parseReplayArgs', () => {
  it('takes the target and the options in any order, keeping --from as written', () => {
    expect(parseReplayArgs(['--json', 'last', '--from', 's40', '--node', 'a2'])).toEqual({
      target: 'last',
      from: 's40',
      node: 'a2',
      json: true,
      summary: false,
    });
  });

  it('asks for the whole conversation, rendered, by default', () => {
    expect(parseReplayArgs(['0007'])).toEqual({ target: '0007', json: false, summary: false });
  });

  it.each([
    [[], 'one conversation folder or workbook run'],
    [['a', 'b'], 'one conversation folder or workbook run'],
    [['a', '--from'], '--from needs a value'],
    [['a', '--from', '--json'], '--from needs a value'],
    [['a', '--node'], '--node needs a value'],
    [['a', '--from', 'x'], 'a channel cursor such as s40'],
    [['a', '--from', '40'], 'a channel cursor such as s40'],
    [['a', '--from', 's'], 'a channel cursor such as s40'],
    [['a', '--session', 'main'], 'Unknown option --session'],
  ])('refuses %j rather than replay something else', (argv, message) => {
    expect(() => parseReplayArgs(argv)).toThrow(ReplayOptionError);
    expect(() => parseReplayArgs(argv)).toThrow(message);
  });
});
