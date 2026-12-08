import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { expandHome, parseChatInput } from '../chat.utils.js';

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

  it('expands a leading ~ and ~/ to the home folder, and nothing else', () => {
    const home = path.join(path.sep, 'home', 'me');
    const expanded = ['~', '~/a.png', '~/my shot.png', '~user/x.png', 'a/~/b.png', '~a.png'].map(
      (typed) => expandHome({ typed, home }),
    );

    expect(expanded).toEqual([
      home,
      path.join(home, 'a.png'),
      path.join(home, 'my shot.png'),
      '~user/x.png',
      'a/~/b.png',
      '~a.png',
    ]);
    // The parser keeps a path as typed: the chat expands it when it stages.
    expect(parseChatInput('/attach ~/a.png')).toEqual({ kind: 'attach', paths: ['~/a.png'] });
  });

  it('says how to use /attach with no path, and never sends it as a message', () => {
    expect(parseChatInput('/attach')).toMatchObject({ kind: 'usage' });
    expect(parseChatInput('/attach   ')).toMatchObject({ kind: 'usage' });
  });

  it('reads /paste with no argument, and says what it takes when given one, never sending it as a message', () => {
    expect(parseChatInput('/paste')).toEqual({ kind: 'paste' });
    expect(parseChatInput('  /paste  ')).toEqual({ kind: 'paste' });
    expect(parseChatInput('/paste shot.png')).toMatchObject({
      kind: 'usage',
      message: expect.stringContaining('clipboard') as string,
    });
  });

  it('reads /attachments with no argument and /detach with at most one name', () => {
    expect(parseChatInput('/attachments')).toEqual({ kind: 'attachments' });
    expect(parseChatInput('/attachments x')).toMatchObject({ kind: 'usage' });
    expect(parseChatInput('/detach')).toEqual({ kind: 'detach', name: undefined });
    expect(parseChatInput('/detach a.png')).toEqual({ kind: 'detach', name: 'a.png' });
    expect(parseChatInput('/detach a.png b.png')).toMatchObject({ kind: 'usage' });
  });
});
