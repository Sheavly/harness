import { describe, expect, it } from 'vitest';
import {
  HOME_PROFILE,
  WORK_PROFILE,
  storedConversation,
  storedId,
} from '../../testing/stored-conversation.fake.js';
import { latestConversationOf, resumingLine } from '../latest-conversation.utils.js';

const pick = (conversations: ReturnType<typeof storedConversation>[]) =>
  latestConversationOf({ conversations, workspace: '/work', profile: WORK_PROFILE })?.id;

describe('latestConversationOf', () => {
  it('is the one of the folder with the latest updatedAt, whatever the order of the list', () => {
    const old = storedConversation({ id: storedId(1), updatedAt: 10 });
    const newest = storedConversation({ id: storedId(2), updatedAt: 30 });
    const middle = storedConversation({ id: storedId(3), updatedAt: 20 });

    expect(pick([old, newest, middle])).toBe(storedId(2));
    expect(pick([newest, middle, old])).toBe(storedId(2));
  });

  it('never picks one of another folder, a parent, a sub folder or another profile', () => {
    const mine = storedConversation({ id: storedId(1), updatedAt: 1 });
    const others = [
      storedConversation({ id: storedId(2), updatedAt: 90, workspace: '/other' }),
      storedConversation({ id: storedId(3), updatedAt: 91, workspace: '/' }),
      storedConversation({ id: storedId(4), updatedAt: 92, workspace: '/work/sub' }),
      storedConversation({ id: storedId(5), updatedAt: 93, profile: HOME_PROFILE }),
    ];

    expect(pick([...others, mine])).toBe(storedId(1));
    expect(pick(others)).toBeUndefined();
  });

  it('tells two with the same updatedAt apart by id, the same either way round', () => {
    const first = storedConversation({ id: storedId(1), updatedAt: 5 });
    const second = storedConversation({ id: storedId(2), updatedAt: 5 });

    expect(pick([first, second])).toBe(storedId(1));
    expect(pick([second, first])).toBe(storedId(1));
  });

  it('is undefined for an empty list', () => {
    expect(pick([])).toBeUndefined();
  });
});

describe('resumingLine', () => {
  it('says the title and the id on one line', () => {
    expect(resumingLine({ id: storedId(1), title: 'fix the build' })).toBe(
      `→ resuming fix the build (${storedId(1)})\n`,
    );
  });

  it('shows a hostile title as one plain line: no escape sequence, no line break', () => {
    const line = resumingLine({
      id: storedId(1),
      title: 'x\u001b]0;pwned\u0007\n→ conversation forged\u2028y',
    });

    expect(line.trimEnd().split('\n')).toHaveLength(1);
    expect(line).not.toContain('\u001b');
    expect(line).not.toContain('\u0007');
    expect(line).not.toContain('\u2028');
    expect(line.endsWith(`(${storedId(1)})\n`)).toBe(true);
  });

  it('cuts a long title', () => {
    const line = resumingLine({ id: storedId(1), title: 'word '.repeat(100) });

    expect(line.length).toBeLessThan(140);
    expect(line).toContain('…');
  });

  it('names a conversation with no title by its id', () => {
    expect(resumingLine({ id: storedId(1), title: '  \n ' })).toBe(
      `→ resuming conversation ${storedId(1)}\n`,
    );
  });
});
