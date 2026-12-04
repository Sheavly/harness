import { describe, expect, it } from 'vitest';
import { parseChatInput } from '../chat.utils.js';

describe('parseChatInput: the attachment commands', () => {
  it('reads /attach with each path, a path with spaces in quotes', () => {
    expect(parseChatInput('/attach a.png ./b/c.pdf')).toEqual({
      kind: 'attach',
      paths: ['a.png', './b/c.pdf'],
    });
    expect(parseChatInput(`/attach "my shot.png" 'other file.txt' x.csv`)).toEqual({
      kind: 'attach',
      paths: ['my shot.png', 'other file.txt', 'x.csv'],
    });
  });

  it('says how to use /attach with no path, and never sends it as a message', () => {
    expect(parseChatInput('/attach')).toMatchObject({ kind: 'usage' });
    expect(parseChatInput('/attach   ')).toMatchObject({ kind: 'usage' });
  });

  it('reads /attachments with no argument and /detach with at most one name', () => {
    expect(parseChatInput('/attachments')).toEqual({ kind: 'attachments' });
    expect(parseChatInput('/attachments x')).toMatchObject({ kind: 'usage' });
    expect(parseChatInput('/detach')).toEqual({ kind: 'detach', name: undefined });
    expect(parseChatInput('/detach a.png')).toEqual({ kind: 'detach', name: 'a.png' });
    expect(parseChatInput('/detach a.png b.png')).toMatchObject({ kind: 'usage' });
  });
});
