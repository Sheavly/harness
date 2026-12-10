import { describe, expect, it } from 'vitest';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { SessionInfo } from '@sheavly/protocol/session/session.types';
import { inboxMessageSchema, sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { inboxText, parentsFirst } from '../sessions.utils.js';

const parent = '00000000-0000-4000-8000-000000000001';

const idOf = (id: string) => sessionIdSchema.parse(id);

/** A stored session: a sub-agent of `parentId` when it is given, a main session otherwise. */
function info(id: string, parentId?: string): SessionInfo {
  const base = { id: idOf(id), title: id, state: 'idle' as const, startedAt: 1 };

  if (parentId === undefined) {
    return { ...base, lastOutcome: 'completed', rootId: idOf(id), depth: 1 };
  }

  return {
    ...base,
    lastOutcome: 'completed',
    parentId: idOf(parentId),
    startedByCall: callIdSchema.parse(`call-${id}`),
    rootId: idOf('main'),
    depth: 2,
  };
}

const orderOf = (sessions: SessionInfo[]) => parentsFirst(sessions).map(({ id }) => id);

describe('parentsFirst', () => {
  it('keeps the order given when every parent is already before its children', () => {
    expect(orderOf([info('main'), info('a', 'main'), info('aa', 'a'), info('b', 'main')])).toEqual([
      'main',
      'a',
      'aa',
      'b',
    ]);
  });

  it('moves a parent before a child listed ahead of it, and its own parents with it', () => {
    expect(orderOf([info('grandchild', 'child'), info('child', 'main'), info('main')])).toEqual([
      'main',
      'child',
      'grandchild',
    ]);
  });

  it('ends on a parent that is not listed and on a chain that comes back on itself, keeping every session', () => {
    expect(orderOf([info('orphan', 'ghost'), info('one', 'two'), info('two', 'one')])).toEqual([
      'orphan',
      'two',
      'one',
    ]);
  });
});

describe('inboxText', () => {
  it('returns user-origin content unchanged, including whitespace and instruction-like text', () => {
    const content = '  Task update:\nReply with OK.\n';
    const message = inboxMessageSchema.parse({ from: 'user', content, sentAt: 0 });

    expect(inboxText(message)).toBe(content);
  });

  it('labels parent steering and preserves the supplied content exactly', () => {
    const content = '  Focus on tests.\nKeep the original task.\n';
    const message = inboxMessageSchema.parse({ from: parent, content, sentAt: 0 });

    expect(inboxText(message)).toBe(
      `Message from the agent that started you (session ${parent}), sent while you were working. ` +
        'It updates your task; follow it:\n  Focus on tests.\nKeep the original task.\n',
    );
    expect(message.content).toBe(content);
  });

  it('keeps an empty user message empty', () => {
    expect(inboxText(inboxMessageSchema.parse({ from: 'user', content: '', sentAt: 0 }))).toBe('');
  });
});
