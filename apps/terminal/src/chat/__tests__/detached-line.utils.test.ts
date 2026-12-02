import { describe, expect, it } from 'vitest';
import { FAKE_CONVERSATION } from '../../testing/workbook-run.fake.js';
import { detachedLine, isGoneTerminal } from '../chat.utils.js';

const ID = FAKE_CONVERSATION;

describe('detachedLine', () => {
  it.each([
    [
      'nothing goes on: how to come back',
      { running: false, queued: 0 },
      `→ detached from conversation ${ID} (resume with --resume ${ID}, end it with /close)\n`,
    ],
    [
      'a run only',
      { running: true, queued: 0 },
      `→ detached from conversation ${ID}; a run is still going. /stop stops it, /close ends the conversation, resume with --resume ${ID}\n`,
    ],
    [
      'lines only, which /stop does not touch',
      { running: false, queued: 2 },
      `→ detached from conversation ${ID}; 2 lines are queued. /close ends the conversation, resume with --resume ${ID}\n`,
    ],
    [
      'one line, singular',
      { running: false, queued: 1 },
      `→ detached from conversation ${ID}; 1 line is queued. /close ends the conversation, resume with --resume ${ID}\n`,
    ],
    [
      'a run and lines',
      { running: true, queued: 2 },
      `→ detached from conversation ${ID}; a run is still going and 2 lines are queued. /stop stops it, /close ends the conversation, resume with --resume ${ID}\n`,
    ],
  ])('says, when %s', (_name, pending, line) => {
    expect(detachedLine({ id: ID, pending })).toBe(line);
    expect(line.trimEnd()).not.toContain('\n');
  });
});

describe('isGoneTerminal', () => {
  it('knows the errors of writing to a terminal that is gone, and no other', () => {
    expect(isGoneTerminal(Object.assign(new Error('x'), { code: 'EPIPE' }))).toBe(true);
    expect(isGoneTerminal(Object.assign(new Error('x'), { code: 'ENOSPC' }))).toBe(false);
    expect(isGoneTerminal(new Error('x'))).toBe(false);
    expect(isGoneTerminal('EPIPE')).toBe(false);
  });
});
