import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { StorageFileError } from '../../errors/storage.errors.js';
import { asStoreError, conversationFolder, historyLogFile } from '../conversation-store.utils.js';

const ROOT = path.resolve(path.sep, 'data', 'conversations');
const ID = '4b1f9a52-3c5e-4a77-9d64-0e2b7f1c8a30';

describe('conversationFolder', () => {
  it('is the id inside the conversations folder', () => {
    expect(conversationFolder({ conversations: ROOT, id: conversationIdSchema.parse(ID) })).toBe(
      path.join(ROOT, ID),
    );
  });

  it.each([
    ['empty', ''],
    ['a parent folder', '..'],
    ['a path', '../x'],
    ['a path behind an id', `${ID}/../..`],
    ['a separator', `a${path.sep}b`],
    ['capitals', ID.toUpperCase()],
    ['a name', 'work'],
    ['a glob', '*'],
  ])('refuses %s, before it is a path', (_label, id) => {
    // A brand can only be parsed, so a caller that skipped parsing is faked by calling untyped.
    const folderOf = () => {
      Reflect.apply(conversationFolder, undefined, [{ conversations: ROOT, id }]);
    };

    expect(folderOf).toThrow(
      expect.objectContaining({ name: 'StoreError', reason: 'failed' }) as Error,
    );
  });
});

describe('historyLogFile', () => {
  const session = '7d9a2c41-5e0b-4f63-8a17-3c6e9b1d4f20';

  it('is the main session’s log, or a sub-agent’s inside the agents folder', () => {
    const folder = path.join(ROOT, ID);

    expect(historyLogFile({ folder, session: undefined })).toBe(path.join(folder, 'history.jsonl'));
    expect(historyLogFile({ folder, session: sessionOf(session) })).toBe(
      path.join(folder, 'agents', `${session}.history.jsonl`),
    );
  });

  it.each(['main', '../../x', '', 'a/b', '..'])('refuses %j, before it is a path', (bad) => {
    expect(() => historyLogFile({ folder: ROOT, session: sessionOf(bad) })).toThrow(
      expect.objectContaining({ name: 'StoreError' }) as Error,
    );
  });
});

describe('asStoreError: what is marked damaged', () => {
  const file = path.join(ROOT, ID, 'history.jsonl');

  it('does not mark a refusal with no cause that no reader marked (a lock that timed out)', () => {
    // Made the way the lock wait makes it: no cause, a reason, no mark.
    const timedOut = new StorageFileError({
      file: `${file}.lock`,
      cause: undefined,
      reason:
        'another process has held this lock for over 10 seconds. If none is running, delete the file',
    });

    expect(asStoreError(timedOut)).toMatchObject({
      name: 'StoreError',
      reason: 'failed',
      damaged: false,
    });
  });

  it('marks a StorageFileError that a reader marked damaged', () => {
    const bad = new StorageFileError({
      file,
      cause: undefined,
      reason: 'line 2 is not valid JSON',
      damaged: true,
    });

    expect(asStoreError(bad)).toMatchObject({ reason: 'failed', damaged: true });
  });

  it('does not mark a disk refusal, which has a cause', () => {
    const refused = new StorageFileError({ file, cause: new Error('EIO') });

    expect(asStoreError(refused)).toMatchObject({ reason: 'failed', damaged: false });
  });
});

function sessionOf(value: string) {
  return sessionIdSchema.parse(value);
}
