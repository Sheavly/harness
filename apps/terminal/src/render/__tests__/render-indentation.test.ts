import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { hearAll, recordingChat } from '../../chat/testing/chat-session.fake.js';
import { stepKindItems } from '../../chat/testing/step-kinds.fake.js';
import { createChatLook } from '../chat-look.utils.js';

/** A step line starts at column 0; its detail hangs a `⎿` at column 2 (a `▸` or output row under it at 4). */
const STEP = /^\S/;
const DETAIL = /^ {2}⎿ \S/;
const UNDER_DETAIL = /^ {4}\S/;

function conversation() {
  const chat = recordingChat({ look: createChatLook() });
  const { items } = chat;

  hearAll({
    session: chat.session,
    items: [
      ...stepKindItems(),
      items.card('started', { node: 'deep', title: 'Deep', depth: 3 }),
      items.card('status', { node: 'deep', title: 'Deep', depth: 3, status: 'reading' }),
    ],
  });

  return stripVTControlCharacters(chat.output())
    .split('\n')
    .filter((line) => line !== '');
}

describe('one indentation scheme in the chat look', () => {
  const rows = conversation();

  it('puts every step line (tool, direct sub-agent, extension) at column 0', () => {
    for (const mark of [
      '⏺ Run',
      '⏺ Start it',
      '◆ worker started',
      '◆ worker completed',
      '⬡ jira:',
      '⬡ Deploy',
    ]) {
      expect(rows.some((row) => row.startsWith(mark))).toBe(true);
    }
  });

  it('hangs a detail under its step with a ⎿ at column 2: a result, a task, a sub-agent’s status', () => {
    expect(rows).toContain('  ⎿ ✓ 11 chars · 0.3s');
    expect(rows).toContain('  ⎿ ↻ running in background as t1');
    expect(rows).toContain('  ⎿ worker: reading');
  });

  it('puts what sits under a detail (an output row, a marker) at column 4', () => {
    expect(rows).toContain('    ▸ 2 earlier lines · /output 1');
    expect(rows).toContain('    f');
  });

  it('indents a deeper sub-agent two columns more, its detail with it', () => {
    expect(rows).toContain('  ◆ Deep started');
    expect(rows).toContain('    ⎿ Deep: reading');
  });

  it('starts every row with a step glyph, a ⎿ detail or a row under one: nothing else is indented', () => {
    for (const row of rows) {
      expect(
        STEP.test(row) || DETAIL.test(row) || UNDER_DETAIL.test(row) || /^ {2,}[◆⎿]/.test(row),
      ).toBe(true);
    }
  });
});
