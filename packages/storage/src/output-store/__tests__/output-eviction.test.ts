import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { now } from '@sheavly/core/clock/clock.helper';
import type { OutputWriter } from '@sheavly/core/output/output.types';
import type { OutputRef } from '@sheavly/protocol/output/output.types';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FileOutputStore } from '../output-store.service.js';

type Limits = NonNullable<ConstructorParameters<typeof FileOutputStore>[0]['limits']>;

const temp = useTempFolder('file-output-eviction-');
const folder = () => path.join(temp.path(), 'outputs');

function store(limits: Limits): FileOutputStore {
  return new FileOutputStore({ folder: folder(), limits });
}

/** Finished logs whose last write is `age` seconds apart, so "oldest" does not depend on timing. */
async function finishedLog(params: { outputs: FileOutputStore; text: string; ageSeconds: number }) {
  const writer = await params.outputs.create();

  writer.append(params.text);
  await writer.close();

  // utimes takes seconds since the epoch.
  const when = now() / 1000 - params.ageSeconds;

  await utimes(path.join(folder(), `${writer.log.ref}.log`), when, when);

  return writer.log.ref;
}

const stored = async () => (await readdir(folder())).sort();

describe('a conversation at its most logs', () => {
  it('stores the new capture and removes the oldest finished log with its record', async () => {
    const outputs = store({ maxLogs: 3 });
    const oldest = await finishedLog({ outputs, text: 'oldest', ageSeconds: 300 });
    const middle = await finishedLog({ outputs, text: 'middle', ageSeconds: 200 });
    const newest = await finishedLog({ outputs, text: 'newest', ageSeconds: 100 });
    const fresh = await outputs.create();

    fresh.append('fresh');

    expect(await fresh.close()).toMatchObject({ status: 'complete', bytes: 5 });
    await expect(outputs.log(oldest)).rejects.toMatchObject({ reason: 'not_found' });
    expect(await outputs.log(middle)).toMatchObject({ status: 'complete' });
    expect(await outputs.log(newest)).toMatchObject({ status: 'complete' });
    expect(await stored()).not.toContain(`${oldest}.json`);
  });

  it('evicts a batch, so the next captures do not each list the folder', async () => {
    const outputs = store({ maxLogs: 20 });
    const refs: OutputRef[] = [];

    for (let index = 0; index < 20; index += 1) {
      refs.push(await finishedLog({ outputs, text: 'x', ageSeconds: 1000 - index }));
    }

    await (await outputs.create()).close();

    // A tenth of 20 is two logs: the two oldest go, the rest stay.
    await expect(outputs.log(refs[0]!)).rejects.toMatchObject({ reason: 'not_found' });
    await expect(outputs.log(refs[1]!)).rejects.toMatchObject({ reason: 'not_found' });
    expect(await outputs.log(refs[2]!)).toMatchObject({ status: 'complete' });
  });

  it('never evicts a capture that is still running, even when it is the oldest', async () => {
    const outputs = store({ maxLogs: 2 });
    const running = await outputs.create();

    running.append('still printing');

    const finished = await finishedLog({ outputs, text: 'done', ageSeconds: 10 });

    await (await outputs.create()).close();

    expect(await outputs.log(running.log.ref)).toMatchObject({ status: 'capturing' });
    await expect(outputs.log(finished)).rejects.toMatchObject({ reason: 'not_found' });
    expect(await running.close()).toMatchObject({ status: 'complete', bytes: 14 });
  });

  it('frees the evicted bytes, so the byte quota counts what is kept', async () => {
    const outputs = store({ maxLogs: 1, quotaBytes: 10 });

    await finishedLog({ outputs, text: '12345678', ageSeconds: 10 });

    const next = await outputs.create();

    next.append('abcdefgh');

    expect(await next.close()).toMatchObject({ status: 'complete', bytes: 8 });
  });

  it('keeps the count right across many starts, never holding more than maxLogs', async () => {
    const outputs = store({ maxLogs: 3 });

    for (let index = 0; index < 10; index += 1) {
      await finishedLog({ outputs, text: 'x', ageSeconds: 100 - index });
    }

    expect((await stored()).filter((name) => name.endsWith('.log'))).toHaveLength(3);
  });

  it('counts what an earlier open left on disk, so a reopened conversation evicts too', async () => {
    const first = await finishedLog({
      outputs: store({}),
      text: 'before reopen',
      ageSeconds: 50,
    });
    const reopened = store({ maxLogs: 1 });

    await (await reopened.create()).close();

    await expect(reopened.log(first)).rejects.toMatchObject({ reason: 'not_found' });
  });

  it('leaves a file that is not named by a reference alone', async () => {
    const outputs = store({ maxLogs: 2 });

    // Written first, so the quota counts it from the start: it takes a slot but is never taken.
    await mkdir(folder(), { recursive: true });
    await writeFile(path.join(folder(), 'notes.log'), 'not a reference');

    const finished = await finishedLog({ outputs, text: 'x', ageSeconds: 10 });

    await (await outputs.create()).close();

    expect(await stored()).toContain('notes.log');
    await expect(outputs.log(finished)).rejects.toMatchObject({ reason: 'not_found' });
  });
});

describe('what eviction never touches', () => {
  const outside = () => path.join(temp.path(), 'outside.txt');

  it('a link named like a log, and what it points at', async () => {
    const outputs = store({ maxLogs: 1 });
    const finished = await finishedLog({ outputs, text: 'x', ageSeconds: 10 });
    const link = path.join(folder(), `${randomUUID()}.log`);

    await writeFile(outside(), 'not a stored output');
    await symlink(outside(), link);
    await (await outputs.create()).close();

    await expect(outputs.log(finished)).rejects.toMatchObject({ reason: 'not_found' });
    expect((await lstat(link)).isSymbolicLink()).toBe(true);
    expect(await readFile(outside(), 'utf8')).toBe('not a stored output');
  });

  it('a folder named like a log, and what is inside it', async () => {
    const outputs = store({ maxLogs: 1 });

    await finishedLog({ outputs, text: 'x', ageSeconds: 10 });

    const impostor = path.join(folder(), `${randomUUID()}.log`);

    await mkdir(impostor);
    await writeFile(path.join(impostor, 'keep.txt'), 'inside');
    await (await outputs.create()).close();

    expect(await readFile(path.join(impostor, 'keep.txt'), 'utf8')).toBe('inside');
  });

  it('another conversation’s outputs', async () => {
    const other = new FileOutputStore({ folder: path.join(temp.path(), 'other-outputs') });
    const theirs = await other.create();

    theirs.append('theirs');
    await theirs.close();

    const outputs = store({ maxLogs: 1 });

    await finishedLog({ outputs, text: 'x', ageSeconds: 10 });
    await (await outputs.create()).close();

    expect(await other.log(theirs.log.ref)).toMatchObject({ status: 'complete', bytes: 6 });
  });
});

describe('concurrent captures at the limit', () => {
  it('keep every running capture’s file and never hold more than maxLogs', async () => {
    const outputs = store({ maxLogs: 4 });
    const running = [await outputs.create(), await outputs.create()];

    // Older than the running captures' files, so they are the ones eviction may take.
    await finishedLog({ outputs, text: 'x', ageSeconds: 200 });
    await finishedLog({ outputs, text: 'x', ageSeconds: 100 });

    const results = await Promise.allSettled(Array.from({ length: 8 }, () => outputs.create()));
    const started = results.flatMap((result) =>
      result.status === 'fulfilled' ? [result.value] : [],
    );
    const holding = [...running, ...started];
    const onDisk = await stored();

    expect(started.length).toBeGreaterThan(0);
    expect(holding.length).toBeLessThanOrEqual(4);
    // Each running capture still has its file: none was evicted from under its writer.
    expect(holding.every((writer) => onDisk.includes(`${writer.log.ref}.log`))).toBe(true);
    await Promise.all(holding.map((writer: OutputWriter) => writer.close()));
    expect((await stored()).filter((name) => name.endsWith('.log')).length).toBeLessThanOrEqual(4);
  });
});

describe('an eviction that fails part way', () => {
  it('still gives back the logs it removed, so the count is not left too high', async () => {
    const outputs = store({ maxLogs: 2 });
    const oldest = await finishedLog({ outputs, text: 'x', ageSeconds: 300 });

    await finishedLog({ outputs, text: 'x', ageSeconds: 200 });
    // The record of the oldest log cannot be removed (a folder is where the file should be), so
    // the eviction throws after that log's file is already gone.
    await rm(path.join(folder(), `${oldest}.json`));
    await mkdir(path.join(folder(), `${oldest}.json`));

    await expect(outputs.create()).rejects.toMatchObject({ reason: 'unavailable' });

    // The removed log gave its slot back: the next capture fits without evicting anything.
    const next = await outputs.create();

    expect((await next.close()).status).toBe('complete');
  });
});
