import {
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { useTempWorkspace } from '@sheavly/workspace/testing/temp-workspace.fake';
import { runReplay } from '../../replay/testing/replay-run.fake.js';
import { saveOldRun } from '../../testing/old-run.fake.js';
import { migrateRuns } from '../migrate.helper.js';
import { migrationExitCode } from '../migrate.utils.js';
import { WorkbookStore } from '../store.service.js';
import type { RunId, RunPaths } from '../workbook.types.js';

/** What every line of a run's log holds, whatever its type. */
const lineSchema = z.object({ channel: z.string() });
const temp = useTempWorkspace({ prefix: 'workbook-migrate-', perTest: true, files: {} });

/** Every file of a folder, by name, with its bytes. */
async function bytesOf(dir: string): Promise<Map<string, Buffer>> {
  const files = new Map<string, Buffer>();

  for (const name of (await readdir(dir)).sort()) {
    files.set(name, await readFile(path.join(dir, name)));
  }

  return files;
}

/** How many rows of each kind a replay drew: the first mark of a row, or `text` for a line of words. */
function rowKinds(out: string): Record<string, number> {
  const kinds: Record<string, number> = {};

  for (const line of out.split('\n').filter((row) => row.trim() !== '')) {
    const first = line.trimStart().charAt(0);
    const kind = /[A-Za-z0-9]/.test(first) ? 'text' : first;

    kinds[kind] = (kinds[kind] ?? 0) + 1;
  }

  return kinds;
}

async function migrated(params: { store: WorkbookStore; runs?: string[]; maxFileBytes?: number }) {
  let told = '';
  const counts = await migrateRuns({
    store: params.store,
    runs: params.runs ?? [],
    maxFileBytes: params.maxFileBytes,
    write: (text) => void (told += text),
  });

  return { counts, told };
}

/** A store whose runs put their log where a folder is, so the move of the partial file fails. */
class BlockedStore extends WorkbookStore {
  override paths(id: RunId): RunPaths {
    const paths = super.paths(id);

    return { ...paths, channels: this.blockerOf(id).blocker };
  }

  blockerOf(id: RunId): { blocker: string } {
    return { blocker: path.join(super.paths(id).dir, 'blocker') };
  }
}

describe('migrating a run saved with the old stream', () => {
  it('writes the channels of a run with a sub-agent and a command, and replay draws the rows the old reader drew', async () => {
    const store = new WorkbookStore(temp.root);
    const id = await saveOldRun({ store, options: { prompt: 'old' } });
    const folder = store.paths(id).dir;
    const old = await runReplay({ folder });
    const { counts } = await migrated({ store });
    const converted = await runReplay({ folder });
    const lines = (await readFile(store.paths(id).channels, 'utf8')).trimEnd().split('\n');
    const channels = lines.map((line) => lineSchema.parse(JSON.parse(line)).channel);

    expect(counts).toMatchObject({ converted: 1, skipped: 0, failed: 0 });
    expect(new Set(channels)).toEqual(new Set(['tree', 'a1', 'a2', 'c3']));
    expect(rowKinds(converted.out)).toEqual(rowKinds(old.out));
    expect(rowKinds(converted.out)).toMatchObject({ '◆': 2, '↻': 1, '⏺': 1 });
    expect(converted.warned).toBe('');
  });

  it('leaves every file the run had byte for byte, and adds only channels.jsonl', async () => {
    const store = new WorkbookStore(temp.root);
    const id = await saveOldRun({ store, options: { prompt: 'old' } });
    const before = await bytesOf(store.paths(id).dir);

    await migrated({ store });

    const after = await bytesOf(store.paths(id).dir);

    expect([...after.keys()]).toEqual([...before.keys(), 'channels.jsonl'].sort());

    for (const [name, bytes] of before) expect(after.get(name)?.equals(bytes), name).toBe(true);
  });

  it('converts nothing the second time, and does not touch what it wrote', async () => {
    const store = new WorkbookStore(temp.root);
    const id = await saveOldRun({ store, options: { prompt: 'old' } });

    await migrated({ store });

    const written = await readFile(store.paths(id).channels, 'utf8');
    const { counts, told } = await migrated({ store });

    expect(counts).toMatchObject({ converted: 0, skipped: 1, failed: 0 });
    expect(told).toContain('converted 0, skipped 1, failed 0');
    expect(await readFile(store.paths(id).channels, 'utf8')).toBe(written);
  });

  it('skips a run that already has channels.jsonl, as it is', async () => {
    const store = new WorkbookStore(temp.root);
    const id = await saveOldRun({ store, options: { prompt: 'old' } });

    await writeFile(store.paths(id).channels, 'recorded\n');

    const { counts, told } = await migrated({ store, runs: [id] });

    expect(counts).toMatchObject({ converted: 0, skipped: 1, failed: 0 });
    expect(told).toContain('skipped (has_channels)');
    expect(await readFile(store.paths(id).channels, 'utf8')).toBe('recorded\n');
  });

  it('skips a run with no old stream, and names runs as show does', async () => {
    const store = new WorkbookStore(temp.root);
    const { id: empty } = await store.beginRun({ id: (number) => `000${String(number)}-empty` });

    await saveOldRun({ store, options: { prompt: 'old' } });

    const all = await migrated({ store });
    const numbered = await migrated({ store, runs: ['2'] });

    expect(all.counts).toMatchObject({ converted: 1, skipped: 1, failed: 0 });
    expect(await readdir(store.paths(empty).dir)).toEqual([]);
    expect(numbered.counts).toMatchObject({ converted: 0, skipped: 1 });
  });

  it('reports a run it cannot convert with a reason, converts the others and fails the command', async () => {
    const store = new WorkbookStore(temp.root);
    const good = await saveOldRun({ store, options: { prompt: 'good' } });
    const corrupt = await saveOldRun({
      store,
      options: { prompt: 'corrupt', stream: 'event: entry\nid: 0\ndata: {"seq":0}\n\n' },
    });
    const noMessages = await saveOldRun({
      store,
      options: { prompt: 'unfinished', withoutMessages: true },
    });
    const { counts, told } = await migrated({ store });

    expect(counts).toMatchObject({ converted: 1, skipped: 0, failed: 2 });
    expect(counts.failedByReason).toEqual({ stream_unreadable: 1, messages_missing: 1 });
    expect(migrationExitCode(counts)).toBe(1);
    expect(told).toContain(`✗ ${corrupt}: failed (stream_unreadable)`);
    expect(told).toContain(`✗ ${noMessages}: failed (messages_missing)`);
    expect(told).toContain('converted 1, skipped 0, failed 2');
    expect(await readdir(store.paths(good).dir)).toContain('channels.jsonl');

    for (const failed of [corrupt, noMessages]) {
      expect(await readdir(store.paths(failed).dir)).not.toContain('channels.jsonl');
    }
  });

  it('refuses a name that leaves runs/ and writes nothing outside it', async () => {
    const store = new WorkbookStore(temp.root);
    const outside = path.join(temp.root, 'outside');

    const id = await saveOldRun({ store, options: { prompt: 'old' } });

    await mkdir(outside);
    await writeFile(path.join(outside, 'sessions.sse'), 'event: entry\n\n');
    await writeFile(path.join(outside, 'messages.json'), '[]');

    const { counts, told } = await migrated({ store, runs: ['..', '../outside', outside] });

    expect(counts).toMatchObject({ converted: 0, failed: 3 });
    expect(counts.failedByReason).toEqual({ unknown_run: 3 });
    expect(told).toContain('failed (unknown_run)');
    expect(await readdir(outside)).toEqual(['messages.json', 'sessions.sse']);
    expect(await readdir(store.runsDir)).toEqual([id]);
    expect(await readdir(store.paths(id).dir)).not.toContain('channels.jsonl');
  });

  it('removes the partial file, and tells the write’s own failure, when the move to its name fails', async () => {
    const store = new BlockedStore(temp.root);
    const id = await saveOldRun({ store, options: { prompt: 'old' } });
    const { blocker } = store.blockerOf(id);

    // The log's name is a folder that holds a file, so the write succeeds and the move cannot.
    await mkdir(blocker);
    await writeFile(path.join(blocker, 'kept'), 'kept');

    const { counts, told } = await migrated({ store });

    expect(counts.failedByReason).toEqual({ unexpected: 1 });
    expect(told).toContain(`✗ ${id}: failed (unexpected)`);
    expect(await readdir(store.paths(id).dir)).not.toContain('blocker.partial');
    expect(await readdir(blocker)).toEqual(['kept']);
  });

  it('refuses a partial file’s name taken by a folder, and leaves the folder and the run as they are', async () => {
    const store = new WorkbookStore(temp.root);
    const id = await saveOldRun({ store, options: { prompt: 'old' } });
    const partial = `${store.paths(id).channels}.partial`;

    await mkdir(partial);
    await writeFile(path.join(partial, 'kept'), 'kept');

    const { counts } = await migrated({ store });

    expect(counts.failedByReason).toEqual({ unexpected: 1 });
    expect(await readdir(partial)).toEqual(['kept']);
    expect(await readdir(store.paths(id).dir)).not.toContain('channels.jsonl');
  });

  it('never writes through a link left at the partial file’s name, and replaces the link', async () => {
    const store = new WorkbookStore(temp.root);
    const id = await saveOldRun({ store, options: { prompt: 'old' } });
    const victim = path.join(temp.root, 'victim.txt');
    const partial = `${store.paths(id).channels}.partial`;

    await writeFile(victim, 'precious');
    await symlink(victim, partial);

    const { counts } = await migrated({ store });

    expect(counts).toMatchObject({ converted: 1, failed: 0 });
    expect(await readFile(victim, 'utf8')).toBe('precious');
    expect(await readdir(store.paths(id).dir)).not.toContain('channels.jsonl.partial');
    expect((await lstat(store.paths(id).channels)).isFile()).toBe(true);
  });

  it('replaces a partial file a crash left, and converts', async () => {
    const store = new WorkbookStore(temp.root);
    const id = await saveOldRun({ store, options: { prompt: 'old' } });

    await writeFile(`${store.paths(id).channels}.partial`, 'half a line');

    const { counts } = await migrated({ store });
    const lines = (await readFile(store.paths(id).channels, 'utf8')).trimEnd().split('\n');

    expect(counts).toMatchObject({ converted: 1, failed: 0 });
    expect(lines.every((line) => lineSchema.safeParse(JSON.parse(line)).success)).toBe(true);
    expect(await readdir(store.paths(id).dir)).not.toContain('channels.jsonl.partial');
  });

  it('refuses a run folder that is a link, and writes nothing into what it points at', async () => {
    const store = new WorkbookStore(temp.root);
    const id = await saveOldRun({ store, options: { prompt: 'old' } });
    const target = path.join(temp.root, 'elsewhere');
    const before = await bytesOf(store.paths(id).dir);

    // The run's folder is moved out of runs/ and linked back in its place.
    await rename(store.paths(id).dir, target);
    await symlink(target, store.paths(id).dir);

    const { counts, told } = await migrated({ store });

    expect(counts).toMatchObject({ converted: 0, failed: 1 });
    expect(counts.failedByReason).toEqual({ not_a_run_folder: 1 });
    expect(told).toContain(`✗ ${id}: failed (not_a_run_folder)`);
    expect(await bytesOf(target)).toEqual(before);
  });

  it('refuses a name in runs/ that is a file, not a folder', async () => {
    const store = new WorkbookStore(temp.root);

    await mkdir(store.runsDir, { recursive: true });
    await writeFile(path.join(store.runsDir, '0001-file'), 'not a run');

    const { counts } = await migrated({ store });

    expect(counts.failedByReason).toEqual({ not_a_run_folder: 1 });
  });

  it('only reads a stream that is a link, and fails with a reason that holds nothing of it', async () => {
    const store = new WorkbookStore(temp.root);
    const id = await saveOldRun({ store, options: { prompt: 'old' } });
    const victim = path.join(temp.root, 'victim.txt');
    const secret = 'event: entry\nid: 0\ndata: secret-words\n\n';

    await writeFile(victim, secret);
    await rm(store.paths(id).sessions);
    await symlink(victim, store.paths(id).sessions);

    const { counts, told } = await migrated({ store });

    expect(counts.failedByReason).toEqual({ stream_unreadable: 1 });
    expect(told).not.toContain('secret-words');
    expect(await readFile(victim, 'utf8')).toBe(secret);
    expect(await readdir(store.paths(id).dir)).not.toContain('channels.jsonl');
  });

  it('refuses a stream or a conversation over the size cap, and converts the other runs', async () => {
    const store = new WorkbookStore(temp.root);
    const good = await saveOldRun({ store, options: { prompt: 'good' } });
    const cap = Math.max(
      (await stat(store.paths(good).sessions)).size,
      (await stat(store.paths(good).messages)).size,
    );
    const bigStream = await saveOldRun({
      store,
      options: { prompt: 'big-stream', stream: 'x'.repeat(cap + 1) },
    });
    const bigMessages = await saveOldRun({ store, options: { prompt: 'big-messages' } });

    await writeFile(store.paths(bigMessages).messages, ' '.repeat(cap + 1));

    const { counts, told } = await migrated({ store, maxFileBytes: cap });

    expect(counts).toMatchObject({ converted: 1, failed: 2 });
    expect(counts.failedByReason).toEqual({ too_large: 2 });
    expect(told).toContain(`✗ ${bigStream}: failed (too_large)`);
    expect(told).toContain(`✗ ${bigMessages}: failed (too_large)`);
    expect(await readdir(store.paths(good).dir)).toContain('channels.jsonl');
    expect(await readdir(store.paths(bigStream).dir)).not.toContain('channels.jsonl');
  });
});
