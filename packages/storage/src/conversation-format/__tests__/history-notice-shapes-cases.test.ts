import { appendFile, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { HistoryNoticeShapesStep } from '@sheavly/runtime/format-steps/history-notice-shapes/history-notice-shapes-step.service';
import { snapshotOf } from '../../testing/channel-migration.fake.js';
import { MAX_LINE_CHARS } from '../../jsonl-file/jsonl-file.constants.js';
import { AGENT_CURRENT, AGENT_OLD, MAIN_HISTORY } from '../../testing/history-world.constants.js';
import {
  fixtureText,
  identityOf,
  openHistoryWorld,
  textIn,
} from '../../testing/history-world.fake.js';
import { conversationFilesOf } from '../conversation-files.helper.js';
import {
  expectListedReadAndDeleted,
  refusalOf,
  refusedOften,
  refusedWritingNothing,
} from '../../testing/format-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('history-notice-shapes-cases-');
const step = new HistoryNoticeShapesStep();

type World = Awaited<ReturnType<typeof openHistoryWorld>>;

/** The step's three questions about the world's conversation, asked of its files as the runner asks. */
async function asked(world: World) {
  const files = conversationFilesOf({
    id: world.id,
    folder: world.folder,
    store: world.store,
  });

  return {
    applies: await step.applies(files),
    satisfied: await step.satisfied(files),
    verify: await step.verify(files),
  };
}

describe('what the step says of a conversation, by its histories', () => {
  it('applies, is not satisfied and does not verify when a history has an old notice', async () => {
    expect(await asked(await openHistoryWorld({ root: temp.path() }))).toEqual({
      applies: true,
      satisfied: false,
      verify: false,
    });
  });

  it('does not apply, is satisfied and verifies once the histories are rewritten', async () => {
    const world = await openHistoryWorld({ root: temp.path() });

    await world.runner.makeCurrent(world.id);

    expect(await asked(world)).toEqual({ applies: false, satisfied: true, verify: true });
  });

  it('is satisfied by a conversation whose histories hold nothing old, and stamps 5 with nothing written', async () => {
    const world = await openHistoryWorld({ root: temp.path() });
    const current = await fixtureText(MAIN_HISTORY);

    await writeFile(
      path.join(world.folder, MAIN_HISTORY),
      current
        .split('\n')
        .filter((line) => !line.includes('"kind":"task-finished"'))
        .join('\n'),
    );
    await rm(path.join(world.folder, AGENT_OLD));

    const before = await identityOf(path.join(world.folder, MAIN_HISTORY));

    expect(await asked(world)).toMatchObject({ applies: false, satisfied: true });
    expect(await world.runner.makeCurrent(world.id)).toMatchObject({ to: 5, current: true });
    expect(await identityOf(path.join(world.folder, MAIN_HISTORY))).toBe(before);
    expect(await readFormatVersion({ folder: world.folder })).toBe(5);
  });

  it.each([
    ['no history at all', async (folder: string) => rm(path.join(folder, MAIN_HISTORY))],
    ['an empty history', async (folder: string) => writeFile(path.join(folder, MAIN_HISTORY), '')],
  ])('is satisfied by %s (nothing to scan), with no agents either', async (_name, change) => {
    const world = await openHistoryWorld({ root: temp.path() });

    await change(world.folder);
    await rm(path.join(world.folder, 'agents'), { recursive: true });

    expect(await world.runner.makeCurrent(world.id)).toMatchObject({ to: 5, current: true });
    expect(await readFormatVersion({ folder: world.folder })).toBe(5);
  });

  it('is satisfied when the agents entry is a file and no folder, which holds no history', async () => {
    const world = await openHistoryWorld({ root: temp.path() });

    await rm(path.join(world.folder, MAIN_HISTORY));
    await rm(path.join(world.folder, 'agents'), { recursive: true });
    await writeFile(path.join(world.folder, 'agents'), 'not a folder');

    expect(await world.runner.makeCurrent(world.id)).toMatchObject({ to: 5, current: true });
  });
});

describe('a conversation an earlier step stops', () => {
  it('is not scanned: a damaged index leaves it at 3, and its histories keep their old notices for the reader to map', async () => {
    const world = await openHistoryWorld({ root: temp.path() });

    await writeFile(world.formatFile, '{"version":3}\n');
    await writeFile(path.join(world.folder, 'index.json'), '{ not json');

    const before = await snapshotOf(world.folder);

    expect(await world.runner.makeCurrent(world.id)).toMatchObject({
      from: 3,
      to: 3,
      current: false,
    });
    expect(await snapshotOf(world.folder)).toEqual(before);
  });
});

describe('a history that is damaged', () => {
  /** The history with a damaged line that names a notice, placed before the old notices. */
  async function damagedWorld(root: string) {
    const world = await openHistoryWorld({ root });
    const file = path.join(world.folder, MAIN_HISTORY);
    const text = await textIn({ folder: world.folder, name: MAIN_HISTORY });

    await writeFile(file, `{"seq":0,"entry":{"role":"notice"\n${text}`);

    return world;
  }

  it('is refused as not current, and so is every other history of the conversation: nothing is written', async () => {
    const world = await damagedWorld(temp.path());
    const before = await snapshotOf(world.folder);

    expect(await asked(world)).toMatchObject({ applies: false, satisfied: false });

    const refusal = await refusalOf(world.runner.makeCurrent(world.id));

    expect(refusal.format).toBe('not_current');
    expect(refusal.message).toContain(
      'stuck at format 4: step history-notice-shapes cannot run for it',
    );
    expect(await snapshotOf(world.folder)).toEqual(before);
    expect(await readFormatVersion({ folder: world.folder })).toBe(4);
  });

  it('is damaged in a later history than one with old notices: that one is not rewritten, and the conversation is refused', async () => {
    const world = await openHistoryWorld({ root: temp.path() });

    await appendFile(path.join(world.folder, AGENT_CURRENT), '{"seq":9,"entry":{"role":"notice"\n');

    expect(await asked(world)).toMatchObject({ applies: false, satisfied: false });
    await refusedWritingNothing({
      folder: world.folder,
      ask: async () => world.runner.makeCurrent(world.id),
    });
  });

  it('holds a line past the line limit: that is damage too, and the conversation is refused', async () => {
    const world = await openHistoryWorld({ root: temp.path() });

    await appendFile(path.join(world.folder, AGENT_CURRENT), `${'x'.repeat(MAX_LINE_CHARS + 1)}\n`);

    expect(await asked(world)).toMatchObject({ applies: false, satisfied: false });
    await refusedWritingNothing({
      folder: world.folder,
      ask: async () => world.upgrading.channels(world.id),
    });
    expect(await readFormatVersion({ folder: world.folder })).toBe(4);
  });

  it('is refused by the decorated store once in the log, however often it is asked for', async () => {
    const world = await damagedWorld(temp.path());

    await refusedOften({ world });
    expect(await readFormatVersion({ folder: world.folder })).toBe(4);
  });

  it('is listed and read by the store as it is, and deleted, though refused', async () => {
    const world = await damagedWorld(temp.path());

    await refusalOf(world.upgrading.channels(world.id));
    await expectListedReadAndDeleted(world);
  });

  it('is not a last line cut off: that is no record, so it is neither damage nor looked at', async () => {
    const world = await openHistoryWorld({ root: temp.path() });

    await appendFile(
      path.join(world.folder, MAIN_HISTORY),
      '{"seq":6,"entry":{"role":"notice","notice":{"task":{"id":"t"}}',
    );

    expect(await asked(world)).toMatchObject({ applies: true, satisfied: false });
  });

  it('is damaged in a line that does not name a notice: copied as it is, and nothing is invented about it', async () => {
    const world = await openHistoryWorld({ root: temp.path() });
    const file = path.join(world.folder, MAIN_HISTORY);

    await appendFile(file, 'not json at all\n');
    await world.runner.makeCurrent(world.id);

    const lines = (await textIn({ folder: world.folder, name: MAIN_HISTORY })).split('\n');

    expect(lines.at(-2)).toBe('not json at all');
    expect(lines).toHaveLength(8);
  });
});

describe('a line that is valid JSON written otherwise than JSON.stringify writes it', () => {
  it('is copied byte for byte, spaces, escapes, a number written 1.0 and a non-UTF-8 byte included', async () => {
    const world = await openHistoryWorld({ root: temp.path() });
    const file = path.join(world.folder, MAIN_HISTORY);
    const odd = [
      Buffer.from('{ "seq" : 6, "entry" : {"role":"user","content":"caf\\u00e9 ', 'utf8'),
      Buffer.from([0xff]),
      Buffer.from(' x", "n": 1.0, "notice": null } }\n', 'utf8'),
    ];

    await appendFile(file, Buffer.concat(odd));
    await world.runner.makeCurrent(world.id);

    const lines = (await readFile(file)).toString('latin1').split('\n');

    expect(lines.at(-2)).toBe(Buffer.concat(odd).toString('latin1').trimEnd());
  });
});

describe('a line the reader would refuse but that is not damaged', () => {
  it('is rewritten like any other when it is an old notice, whatever else is wrong with the record', async () => {
    const world = await openHistoryWorld({ root: temp.path() });
    const file = path.join(world.folder, MAIN_HISTORY);

    await appendFile(
      file,
      `${JSON.stringify({ seq: 6, entry: { role: 'notice', notice: { kind: 'x', task: { id: 't' } } } })}\n`,
    );
    await world.runner.makeCurrent(world.id);

    expect((await textIn({ folder: world.folder, name: MAIN_HISTORY })).split('\n').at(-2)).toBe(
      '{"seq":6,"entry":{"role":"notice","notice":{"kind":"x","task":{"id":"t","kind":"task"}}}}',
    );
  });
});
