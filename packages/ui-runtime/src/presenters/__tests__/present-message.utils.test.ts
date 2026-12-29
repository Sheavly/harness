import { describe, expect, it } from 'vitest';
import { presentedText, presentedViewProblems } from '../../testing/presented-view.fake.js';
import { messageItem, storedMessage } from '../../testing/presenter-items.fake.js';
import { presentMessage } from '../present-message.utils.js';
import { viewKeyOf } from '../presented-view.utils.js';

const messageOf = (text: string, reason = 'completed') =>
  messageItem({ kind: 'message', id: '10000000-0000-4000-8000-0000000000aa', text, reason });

describe('presentMessage', () => {
  it('is a transcript view owned by the harness, keyed by the item, valid on the wire', () => {
    const stored = storedMessage();
    const view = presentMessage(stored);

    expect(view).toMatchObject({
      owner: { by: 'harness' },
      key: `message.${stored.id}`,
      surface: 'transcript',
    });
    expect(presentedViewProblems(view)).toEqual([]);
  });

  it('turns markdown into core components, so no UI parses it', () => {
    const view = presentMessage(storedMessage());
    const text = presentedText(view);

    expect(JSON.stringify(view.root)).not.toContain('"markdown"');
    expect(text).toContain('Done');
    expect(text).toContain('npm test');
    expect(text).toContain('https://example.com/docs');
    expect(text).toContain('a.ts');
  });

  it('says how a reply that did not end well ended', () => {
    expect(presentedText(presentMessage(messageOf('partial', 'interrupted')))).toContain(
      'interrupted',
    );
    expect(presentedText(presentMessage(messageOf('partial', 'failed')))).toContain('failed');
    expect(presentedText(presentMessage(messageOf('whole')))).not.toContain('interrupted');
  });

  it('falls back to plain text with a note when the markdown rule refuses the reply', () => {
    // Nesting past the rule's bound: the wire refuses it, so it is shown as text instead.
    const view = presentMessage(messageOf(`${'> '.repeat(40)}deep`));
    const text = presentedText(view);

    expect(presentedViewProblems(view)).toEqual([]);
    expect(text).toContain('deep');
    expect(text).toContain('Shown as plain text');
  });

  it('shows what a model wrote that could hide something as its code point, and says so', () => {
    const text = presentedText(presentMessage(messageOf(`${'> '.repeat(40)}ok\u202e\u0007`)));

    expect(text).toContain('⟦U+202E⟧');
    expect(text).toContain('special character');
  });

  it('never throws, and the view it makes is valid whatever the reply holds', () => {
    const replies = [
      'word '.repeat(1638),
      `${'*'.repeat(8000)}${'`'.repeat(100)}`,
      '\u0000'.repeat(8192),
      '[a](javascript:alert(1)) <script>x</script>',
    ];

    for (const reply of replies) {
      expect(presentedViewProblems(presentMessage(messageOf(reply)))).toEqual([]);
    }
  });
});

describe('viewKeyOf', () => {
  it('is a valid view key whatever the id holds', () => {
    expect(viewKeyOf({ kind: 'approval', name: 'AB CD/../é\n' })).toBe('approval.ab-cd------');
  });

  it('is cut to a length a view key allows', () => {
    expect(viewKeyOf({ kind: 'approval', name: 'a'.repeat(1000) }).length).toBeLessThanOrEqual(128);
  });
});
