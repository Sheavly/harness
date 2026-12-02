import { describe, expect, it } from 'vitest';
import { storedId } from '../../testing/stored-conversation.fake.js';
import { resumeArgs } from '../resume-args.utils.js';

const NEEDS_ID = '--resume requires a conversation id';

describe('resumeArgs', () => {
  it('has no resume without the flag, and keeps the arguments', () => {
    expect(resumeArgs(['hello'])).toEqual({ resume: undefined, args: ['hello'] });
  });

  it('takes the id after the flag out of the arguments', () => {
    expect(resumeArgs(['--resume', storedId(1), 'say hello'])).toEqual({
      resume: storedId(1),
      args: ['say hello'],
    });
  });

  it('asks for the latest with the flag alone', () => {
    expect(resumeArgs(['--resume'])).toEqual({ resume: 'latest', args: [] });
  });

  it('asks for the latest when another flag follows, which stays an argument', () => {
    expect(resumeArgs(['--resume', '--trust'])).toEqual({ resume: 'latest', args: ['--trust'] });
    expect(resumeArgs(['--trust', '--resume', '--profile', 'x'])).toEqual({
      resume: 'latest',
      args: ['--trust', '--profile', 'x'],
    });
  });

  it('refuses a word that is not an id, rather than resuming another conversation', () => {
    expect(() => resumeArgs(['--resume', 'not-a-uuid'])).toThrow(NEEDS_ID);
    expect(() => resumeArgs(['--resume', 'hello'])).toThrow(NEEDS_ID);
  });

  it('says how to resume the latest when a word follows the flag', () => {
    expect(() => resumeArgs(['--resume', 'fix the bug'])).toThrow(
      '--resume requires a conversation id, or no value to resume the latest conversation of this folder',
    );
  });

  it('reads --resume=<id> as --resume <id>', () => {
    expect(resumeArgs(['--trust', `--resume=${storedId(1)}`, 'say hello'])).toEqual({
      resume: storedId(1),
      args: ['--trust', 'say hello'],
    });
  });

  it('refuses --resume= with no id or a value that is not one', () => {
    expect(() => resumeArgs(['--resume='])).toThrow(NEEDS_ID);
    expect(() => resumeArgs(['--resume=not-an-id'])).toThrow(NEEDS_ID);
  });

  it('leaves a word that only contains --resume= alone', () => {
    expect(resumeArgs([`say --resume=${storedId(1)}`])).toEqual({
      resume: undefined,
      args: [`say --resume=${storedId(1)}`],
    });
  });
});
