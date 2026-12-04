import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_ATTACHMENTS_PER_MESSAGE } from '@sheavly/protocol/attachment/attachment.constants';
import { useTempFolders } from '@sheavly/testing/files/temp-folders.fake';
import { MAX_ATTACHMENT_TOTAL_BYTES } from '../attachment-files.constants.js';
import { StagedAttachments } from '../staged-attachments.service.js';

const folders = useTempFolders({ prefix: 'staged-', names: ['work', 'other'] });
const MB = 1024 * 1024;

/** Stages each of `names` as its own overlapping call, and how many were staged and refused. */
async function overlapping(params: { staged: StagedAttachments; names: string[] }) {
  const outcomes = await Promise.all(
    params.names.map(async (name) => {
      const [outcome] = await params.staged.stage({ cwd: folders.work, paths: [name] });

      return outcome;
    }),
  );
  const refused = outcomes.flatMap((outcome) => (outcome?.kind === 'refused' ? [outcome] : []));

  return { staged: outcomes.length - refused.length, refused };
}

describe('StagedAttachments, overlapping stages', () => {
  it('stages at most 20 files when more are staged at once', async () => {
    const names = Array.from(
      { length: MAX_ATTACHMENTS_PER_MESSAGE + 5 },
      (_, n) => `f${String(n)}.txt`,
    );

    await Promise.all(names.map((name) => writeFile(path.join(folders.work, name), 'x')));

    const staged = new StagedAttachments();
    const result = await overlapping({ staged, names });

    expect(result.staged).toBe(MAX_ATTACHMENTS_PER_MESSAGE);
    expect(result.refused).toHaveLength(5);
    expect(result.refused.every(({ reason }) => reason.includes('at most 20 files'))).toBe(true);
    expect(staged.files).toHaveLength(MAX_ATTACHMENTS_PER_MESSAGE);
  });

  it('stages files that together hold more than 3 MB only while they fit', async () => {
    const names = ['a.txt', 'b.txt', 'c.txt', 'd.txt'];

    await Promise.all(
      names.map((name) => writeFile(path.join(folders.work, name), Buffer.alloc(MB))),
    );

    const staged = new StagedAttachments();
    const result = await overlapping({ staged, names });

    expect(result.staged).toBe(3);
    expect(result.refused).toHaveLength(1);
    expect(result.refused[0]?.reason).toBe(
      `the staged files may hold ${String(MAX_ATTACHMENT_TOTAL_BYTES)} bytes together`,
    );
    expect(staged.files.reduce((sum, { label }) => sum + label.bytes, 0)).toBe(3 * MB);
  });

  it('stages one of two files with the same name staged at once', async () => {
    await writeFile(path.join(folders.work, 'same.txt'), 'one');
    await writeFile(path.join(folders.other, 'same.txt'), 'two');

    const staged = new StagedAttachments();
    const outcomes = await Promise.all([
      staged.stage({ cwd: folders.work, paths: ['same.txt'] }),
      staged.stage({ cwd: folders.other, paths: ['same.txt'] }),
    ]);
    const kinds = outcomes.flat().map(({ kind }) => kind);

    expect(kinds.toSorted()).toEqual(['refused', 'staged']);
    expect(staged.files).toHaveLength(1);
    expect(outcomes.flat().find(({ kind }) => kind === 'refused')).toMatchObject({
      reason: 'a file with that name is already staged; /detach it first',
    });
  });

  it('refuses a file that grew past the limit by its size and stages nothing', async () => {
    await writeFile(path.join(folders.work, 'big.txt'), Buffer.alloc(2 * MB + 1));

    const staged = new StagedAttachments();
    const [outcome] = await staged.stage({ cwd: folders.work, paths: ['big.txt'] });

    expect(outcome).toMatchObject({ kind: 'refused' });
    expect(staged.files).toEqual([]);
  });
});
