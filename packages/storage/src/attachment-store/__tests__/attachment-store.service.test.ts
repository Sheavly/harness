import { execFile, spawnSync } from 'node:child_process';
import {
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  truncate,
  utimes,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { now } from '@sheavly/core/clock/clock.helper';
import { type AttachmentError } from '@sheavly/core/errors/attachment.errors';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { failureOf } from '@sheavly/testing/store/attachment-contract.fake';
import { expectPrivate, useTempFolder } from '../../testing/temp-folder.fake.js';
import { FileAttachmentStore } from '../attachment-store.service.js';
import type { AttachmentLimits } from '../attachment-store.types.js';

const temp = useTempFolder('file-attachments-');
const folder = () => path.join(temp.path(), 'attachments');
const store = (limits?: Partial<AttachmentLimits>) =>
  new FileAttachmentStore({ folder: folder(), ...(limits && { limits }) });
const posix = process.platform !== 'win32';
const FILE = {
  bytes: Uint8Array.of(1, 2, 3, 4, 5),
  mediaType: 'image/png',
  name: 'secret-plan.png',
};

const run = promisify(execFile);
const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

/** Makes `file` look written two hours ago, older than a stray file is kept. */
async function age(file: string): Promise<void> {
  const thenSeconds = (now() - TWO_HOURS_MS) / 1000;

  await utimes(file, thenSeconds, thenSeconds);
}

const bytesFile = (stored: StoredAttachment) => path.join(folder(), `${stored.attachment}.bin`);
const recordFile = (stored: StoredAttachment) => path.join(folder(), `${stored.attachment}.json`);

/** The failure is storage's: `unavailable`, with its cause kept and no path in the words. */
function expectUnavailable(failure: AttachmentError): void {
  expect(failure.reason).toBe('unavailable');
  expect(failure.cause).toBeDefined();
  expect(failure.message).not.toContain(temp.path());
  expect(failure.message).not.toMatch(/[\\/]/);
}

/** `info` and `read` of a stored attachment both refuse it as unavailable. */
async function expectNeitherReads(params: {
  attachments: FileAttachmentStore;
  stored: StoredAttachment;
}): Promise<void> {
  const { attachments, stored } = params;

  expectUnavailable(await failureOf(attachments.info(stored.attachment)));
  expectUnavailable(await failureOf(attachments.read(stored.attachment)));
}

describe('what FileAttachmentStore keeps on disk', () => {
  it('names the files for the reference alone, never for the file name or media type', async () => {
    const stored = await store().put(FILE);

    expect((await readdir(folder())).sort()).toEqual(
      [`${stored.attachment}.bin`, `${stored.attachment}.json`].sort(),
    );
    expect(JSON.parse(await readFile(recordFile(stored), 'utf8'))).toMatchObject({
      attachment: stored.attachment,
      name: 'secret-plan.png',
      mediaType: 'image/png',
      bytes: 5,
    });
    expect([...(await readFile(bytesFile(stored)))]).toEqual([1, 2, 3, 4, 5]);
  });

  it.skipIf(!posix)('keeps the files and the folder private to the user', async () => {
    const stored = await store().put(FILE);

    await expectPrivate(bytesFile(stored));
    await expectPrivate(recordFile(stored));
  });

  it('leaves no temp file behind a put', async () => {
    await store().put(FILE);

    expect((await readdir(folder())).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('refuses what its record could not hold, and writes nothing for it', async () => {
    const attachments = store();

    for (const bad of [
      { bytes: new Uint8Array(0), mediaType: 'text/plain' },
      { bytes: Uint8Array.of(1), mediaType: 'not a media type' },
      { bytes: Uint8Array.of(1), mediaType: 'text/plain', name: '../escape' },
    ]) {
      expect((await failureOf(attachments.put(bad))).reason).toBe('invalid_attachment');
    }

    await expect(readdir(folder())).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('FileAttachmentStore across a reopen', () => {
  it('reads what an earlier store kept', async () => {
    const stored = await store().put(FILE);

    expect(await store().info(stored.attachment)).toEqual(stored);
  });

  it('counts what is on disk, so a restart does not reset the quota', async () => {
    await store().put(FILE);
    await store().put(FILE);

    expect((await failureOf(store({ maxFiles: 2 }).put(FILE))).reason).toBe('quota_exceeded');
    expect((await failureOf(store({ maxBytes: 10 }).put(FILE))).reason).toBe('quota_exceeded');
  });

  it('removes what a crash left once it is old (temp files, bytes with no record, a record with no bytes) and does not count it', async () => {
    const stored = await store().put(FILE);
    const orphan = path.join(folder(), `${crypto.randomUUID()}.bin`);
    const leftover = path.join(folder(), `${stored.attachment}.bin.${crypto.randomUUID()}.tmp`);
    const bare = path.join(folder(), `${crypto.randomUUID()}.json`);

    for (const file of [orphan, leftover, bare]) {
      await writeFile(file, new Uint8Array(100));
      await age(file);
    }

    await store({ maxBytes: 12 }).put({ bytes: Uint8Array.of(1), mediaType: 'text/plain' });

    expect(await readdir(folder())).toHaveLength(4);

    for (const file of [orphan, leftover, bare]) {
      await expect(stat(file)).rejects.toMatchObject({ code: 'ENOENT' });
    }
  });

  it('leaves what is young alone, as another writer may be making it, and counts its bytes', async () => {
    const orphan = path.join(folder(), `${crypto.randomUUID()}.bin`);
    const leftover = path.join(folder(), `${crypto.randomUUID()}.bin.${crypto.randomUUID()}.tmp`);
    const bare = path.join(folder(), `${crypto.randomUUID()}.json`);

    await mkdir(folder());

    for (const file of [orphan, leftover, bare]) await writeFile(file, new Uint8Array(100));

    // 200 bytes of writes in flight take room; the record with no bytes counts for nothing.
    expect(
      (await failureOf(store({ maxBytes: 204 }).put({ ...FILE, bytes: new Uint8Array(5) }))).reason,
    ).toBe('quota_exceeded');
    await expect(
      store({ maxBytes: 300 }).put({ ...FILE, bytes: new Uint8Array(5) }),
    ).resolves.toMatchObject({ bytes: 5 });

    for (const file of [orphan, leftover, bare]) await expect(stat(file)).resolves.toBeDefined();
  });

  it('answers not_found for bytes that have no record', async () => {
    const attachments = store();
    const orphan = attachmentRefSchema.parse(crypto.randomUUID());

    await attachments.put(FILE);
    await writeFile(path.join(folder(), `${orphan}.bin`), Uint8Array.of(1));

    expect((await failureOf(attachments.read(orphan))).reason).toBe('not_found');
    expect((await failureOf(attachments.info(orphan))).reason).toBe('not_found');
  });
});

describe('FileAttachmentStore reading what was damaged', () => {
  it('reads a record that is not JSON, or not a record, as unavailable, never as success', async () => {
    for (const damage of ['{ not json', '{"attachment": 1}', '{}', '[]']) {
      const attachments = store();
      const stored = await attachments.put(FILE);

      await writeFile(recordFile(stored), damage);
      await expectNeitherReads({ attachments, stored });
    }
  });

  it('reads a record that names another attachment as unavailable', async () => {
    const attachments = store();
    const stored = await attachments.put(FILE);

    await writeFile(
      recordFile(stored),
      JSON.stringify({ ...stored, attachment: crypto.randomUUID() }),
    );
    expectUnavailable(await failureOf(attachments.read(stored.attachment)));
  });

  it('reads bytes that were truncated, grown or removed as unavailable', async () => {
    for (const damage of ['truncate', 'grow', 'remove'] as const) {
      const attachments = store();
      const stored = await attachments.put(FILE);

      if (damage === 'truncate') await truncate(bytesFile(stored), 2);
      if (damage === 'grow') await writeFile(bytesFile(stored), new Uint8Array(9));
      if (damage === 'remove') await rm(bytesFile(stored));
      await expectNeitherReads({ attachments, stored });
    }
  });
});

describe.skipIf(!posix)('FileAttachmentStore and links', () => {
  it('does not follow a link planted for the bytes', async () => {
    const attachments = store();
    const stored = await attachments.put(FILE);
    const outside = path.join(temp.path(), 'outside.bin');

    await writeFile(outside, FILE.bytes);
    await rm(bytesFile(stored));
    await symlink(outside, bytesFile(stored));

    expectUnavailable(await failureOf(attachments.read(stored.attachment)));
    expectUnavailable(await failureOf(attachments.info(stored.attachment)));
  });

  it('does not follow a link planted for the record', async () => {
    const attachments = store();
    const stored = await attachments.put(FILE);
    const outside = path.join(temp.path(), 'outside.json');

    await writeFile(outside, JSON.stringify(stored));
    await rm(recordFile(stored));
    await symlink(outside, recordFile(stored));

    expectUnavailable(await failureOf(attachments.read(stored.attachment)));
  });

  it('does not write through a folder that is a link', async () => {
    const elsewhere = path.join(temp.path(), 'elsewhere');

    await mkdir(elsewhere);
    await symlink(elsewhere, folder());

    expectUnavailable(await failureOf(store().put(FILE)));
    expect(await readdir(elsewhere)).toEqual([]);
  });

  it('does not count a link or a folder named like an attachment', async () => {
    const attachments = store();

    await attachments.put(FILE);

    const outside = path.join(temp.path(), 'big.bin');
    const planted = crypto.randomUUID();

    await writeFile(outside, new Uint8Array(1000));
    await symlink(outside, path.join(folder(), `${planted}.bin`));
    await writeFile(path.join(folder(), `${planted}.json`), '{}');

    await expect(store({ maxBytes: 20 }).put(FILE)).resolves.toMatchObject({ bytes: 5 });
  });

  it('leaves an old record alone when its bytes are a link or a folder, since they are not missing', async () => {
    const attachments = store();
    const first = await attachments.put(FILE);
    const second = await attachments.put(FILE);
    const outside = path.join(temp.path(), 'outside.bin');

    await writeFile(outside, FILE.bytes);
    await rm(bytesFile(first));
    await symlink(outside, bytesFile(first));
    await rm(bytesFile(second));
    await mkdir(bytesFile(second));

    for (const stored of [first, second]) await age(recordFile(stored));

    // A new store measures the folder, which is when strays are removed.
    await store().put(FILE);

    for (const stored of [first, second]) {
      await expect(stat(recordFile(stored))).resolves.toBeDefined();
    }

    await expect(stat(outside)).resolves.toBeDefined();
  });
});

describe('FileAttachmentStore under a parent that is not a folder', () => {
  it('refuses a put as unavailable, not not_found, since the path is damaged and not absent', async () => {
    const plain = path.join(temp.path(), 'plain-file');

    await writeFile(plain, 'x');

    const damaged = new FileAttachmentStore({ folder: path.join(plain, 'conv', 'attachments') });

    expectUnavailable(await failureOf(damaged.put(FILE)));
  });
});

const planters: Record<string, (file: string) => Promise<unknown>> = {
  'a fifo': (file) => run('mkfifo', [file]),
  'a folder': (file) => mkdir(file),
};

/** A system without the `mkfifo` command (a minimal container) cannot plant a pipe: those tests are skipped. */
const hasMkfifo = posix && spawnSync('mkfifo', ['--help']).error === undefined;

describe.skipIf(!posix)('FileAttachmentStore and a name planted that is not a regular file', () => {
  // A pipe opened for reading waits for a writer for ever: these end by the test's timeout if it does.
  for (const kind of Object.keys(planters)) {
    const skip = kind === 'a fifo' && !hasMkfifo;

    it.skipIf(skip)(
      `reads ${kind} planted for the bytes as unavailable, without waiting on it`,
      async () => {
        const attachments = store();
        const stored = await attachments.put(FILE);

        await rm(bytesFile(stored));
        await planters[kind]?.(bytesFile(stored));
        await expectNeitherReads({ attachments, stored });
      },
      5000,
    );

    it.skipIf(skip)(
      `reads ${kind} planted for the record as unavailable, without waiting on it`,
      async () => {
        const attachments = store();
        const stored = await attachments.put(FILE);

        await rm(recordFile(stored));
        await planters[kind]?.(recordFile(stored));
        await expectNeitherReads({ attachments, stored });
      },
      5000,
    );
  }

  it('reads a record bigger than a record can be as unavailable', async () => {
    const attachments = store();
    const stored = await attachments.put(FILE);

    await writeFile(recordFile(stored), `${JSON.stringify(stored)}${' '.repeat(70_000)}`);
    await expectNeitherReads({ attachments, stored });
  });
});

describe('FileAttachmentStore when its conversation is deleted', () => {
  it('refuses a put after retire, and after resume works again with the quota measured anew', async () => {
    const attachments = store({ maxFiles: 1 });
    const stored = await attachments.put(FILE);

    await attachments.retire();
    expect((await failureOf(attachments.put(FILE))).reason).toBe('unavailable');

    // The delete that failed had already taken the files: the count must not remember them.
    await rm(bytesFile(stored));
    await rm(recordFile(stored));
    attachments.resume();

    await expect(attachments.put(FILE)).resolves.toMatchObject({ bytes: 5 });
    expect((await failureOf(attachments.put(FILE))).reason).toBe('quota_exceeded');
  });

  it('refuses a put made while the delete runs, whether it later fails or not, and takes one after resume', async () => {
    const attachments = store();

    await attachments.put(FILE);

    const retiring = attachments.retire();
    const racing = failureOf(attachments.put(FILE));

    await retiring;
    expect((await racing).reason).toBe('unavailable');
    attachments.resume();
    await expect(attachments.put(FILE)).resolves.toMatchObject({ bytes: 5 });
  });
});

describe('FileAttachmentStore for a conversation that is not stored', () => {
  it('refuses a put as not_found and makes no folder, not even the conversation’s', async () => {
    const missing = new FileAttachmentStore({
      folder: path.join(temp.path(), 'no-such-conversation', 'attachments'),
    });

    expect((await failureOf(missing.put(FILE))).reason).toBe('not_found');
    expect(await readdir(temp.path())).toEqual([]);
  });
});
