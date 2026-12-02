import { describe, expect, it } from 'vitest';
import { ConversationsError } from '../../errors/cli.errors.js';
import { listedConversation } from '../../testing/conversations-world.fake.js';
import { resolveConversation } from '../resolve-id.utils.js';

const FIRST = '4f2a9c10-0000-4000-8000-000000000001';
const SECOND = '4f2a9c77-0000-4000-8000-000000000002';
const THIRD = 'b00b1e55-0000-4000-8000-000000000003';
const conversations = [
  listedConversation({ id: FIRST, title: 'first one' }),
  listedConversation({ id: SECOND, title: 'second one' }),
  listedConversation({ id: THIRD, title: 'third one' }),
];

/** The message `resolveConversation` refuses `input` with. */
function refusal(input: string): string {
  try {
    resolveConversation({ input, conversations });
  } catch (caughtError) {
    if (caughtError instanceof ConversationsError) return caughtError.message;

    throw caughtError;
  }

  return 'not refused';
}

describe('resolveConversation', () => {
  it('finds the one conversation a unique prefix starts', () => {
    expect(resolveConversation({ input: 'b00b', conversations }).id).toBe(THIRD);
    expect(resolveConversation({ input: '4f2a9c1', conversations }).id).toBe(FIRST);
  });

  it('finds a conversation by its whole id, and by its short id as the list prints it', () => {
    expect(resolveConversation({ input: SECOND, conversations }).id).toBe(SECOND);
    expect(resolveConversation({ input: SECOND.slice(0, 8), conversations }).id).toBe(SECOND);
  });

  it('reads the prefix without regard to case and around white space', () => {
    expect(resolveConversation({ input: ' B00B1E ', conversations }).id).toBe(THIRD);
  });

  it('refuses a start that two conversations share, naming each with its title', () => {
    expect(refusal('4f2a')).toBe(
      '"4f2a" matches 2 conversations: 4f2a9c10 "first one", 4f2a9c77 "second one". Give more of the id.',
    );
  });

  it('names the first five candidates and counts the rest', () => {
    const many = Array.from({ length: 7 }, (_unused, index) =>
      listedConversation({ id: `abcd0000-0000-4000-8000-00000000000${String(index)}` }),
    );

    expect(() => resolveConversation({ input: 'abcd', conversations: many })).toThrow(
      /matches 7 conversations: .* and 2 more\./,
    );
  });

  it('refuses a start that matches nothing, and a whole id that is not listed, as unknown', () => {
    expect(refusal('ffff')).toBe('no conversation matches "ffff"');

    const unlisted = '00000000-0000-4000-8000-0000000000aa';

    expect(refusal(unlisted)).toBe(`no conversation matches "${unlisted}"`);
  });

  it('refuses a start shorter than four characters before it looks at the list', () => {
    expect(refusal('4f2')).toBe(
      '"4f2" is too short to name a conversation: give at least 4 characters of its id (see `sheavly conversations list`)',
    );
    expect(refusal('')).toContain('too short');
  });

  it('matches only the id from its beginning, and only hex digits and dashes', () => {
    expect(refusal('9c10')).toBe('no conversation matches "9c10"');
    expect(refusal('4f2a%')).toBe('no conversation matches "4f2a%"');
    expect(resolveConversation({ input: '4f2a9c10-', conversations }).id).toBe(FIRST);
  });

  it('writes what the user typed escaped, so a hostile argument cannot steer the terminal', () => {
    expect(refusal('\u001b[2Jzzzz')).toBe('no conversation matches "\\u001b[2Jzzzz"');
  });

  it('writes a hostile title escaped in the ambiguity list', () => {
    const hostile = [
      listedConversation({ id: FIRST, title: 'one\u001b[31m\u202E' }),
      listedConversation({ id: SECOND, title: 'two\nline' }),
    ];

    expect(() => resolveConversation({ input: '4f2a', conversations: hostile })).toThrow(
      '4f2a9c10 "one\\u001b[31m\\u202e", 4f2a9c77 "two line"',
    );
  });
});
