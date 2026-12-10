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

  it('takes --step alone and with --node views, and says nothing of it otherwise', () => {
    expect(parseReplayArgs(['0007', '--step'])).toEqual({
      target: '0007',
      json: false,
      summary: false,
      step: true,
    });
    expect(parseReplayArgs(['--node', 'views', '0007', '--step'])).toEqual({
      target: '0007',
      node: 'views',
      json: false,
      summary: false,
      step: true,
    });
    expect(parseReplayArgs(['0007'])).not.toHaveProperty('step');
  });

  it('shows a control character of a node it refuses as a visible code, never as itself', () => {
    const refusal = () => parseReplayArgs(['a', '--step', '--node', 'a\u001b[31m1']);

    expect(refusal).toThrow('(got --node a\\u001b[31m1)');
    expect(refusal).not.toThrow('\u001b');
  });

  it.each([
    [['a', '--step', '--json'], '--step draws the views as text: it cannot go with --json'],
    [['a', '--summary', '--step'], '--step draws the views as text: it cannot go with --summary'],
    [['a', '--step', '--node', 'views', '--from', 's2'], 'it cannot go with --from'],
    [
      ['a', '--step', '--node', 'a1'],
      'use it with --node views, or with no --node (got --node a1)',
    ],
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
