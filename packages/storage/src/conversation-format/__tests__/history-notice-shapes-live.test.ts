import { appendFile, lstat, readFile, readdir, rename, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { HistoryNoticeShapesStep } from '@sheavly/runtime/format-steps/history-notice-shapes/history-notice-shapes-step.service';
import { AGENT_CURRENT, AGENT_OLD, MAIN_HISTORY } from '../../testing/history-world.constants.js';
import {
  expectHistory,
  fixtureText,
  identityOf,
  openHistoryWorld,
  textIn,
} from '../../testing/history-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { conversationFilesOf } from '../conversation-files.helper.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('history-notice-shapes-live-');
const DAMAGED = '{"seq":9,"entry":{"role":"notice"\n';
const WRITTEN = {
  seq: 6,
  entry: { role: 'user' as const, content: 'Invented line a live writer appends' },
};

/** The names in the conversation's folder and its `agents` folder that are not the histories themselves. */
async function leftovers(folder: string): Promise<string[]> {
  const names = [
    ...(await readdir(folder)),
    ...(await readdir(path.join(folder, 'agents'))).map((name) => `agents/${name}`),
  ];

  return names.filter((name) => /\.(before-5|replace|copy)$/.test(name));
}

describe('a conversation let through while a history it has is damaged', () => {
  /** Opened at version 4 with a writer appending to the main history, whose old notices wait for a rewrite. */
  async function openedWithAWriter() {
    const world = await openHistoryWorld({ root: temp.path() });
    const damaged = path.join(world.folder, AGENT_CURRENT);
    const clean = await readFile(damaged);

    await appendFile(damaged, DAMAGED);
    await world.upgrading.channels(world.id);
    await world.upgrading.history({ id: world.id }).append([WRITTEN]);

    return { world, damaged, clean };
  }

  it('is not rewritten when the damage is gone: a writer holds the history, so the step is not asked again in this process', async () => {
    const { world, damaged, clean } = await openedWithAWriter();
    const main = path.join(world.folder, MAIN_HISTORY);
    const before = {
      text: await textIn({ folder: world.folder, name: MAIN_HISTORY }),
      ino: await identityOf(main),
    };

    await writeFile(damaged, clean);
    await world.upgrading.channels(world.id);
    await world.upgrading.channels(world.id);

    expect(await textIn({ folder: world.folder, name: MAIN_HISTORY })).toBe(before.text);
    expect(await identityOf(main)).toBe(before.ino);
    expect(await leftovers(world.folder)).toEqual([]);
    expect(await readFormatVersion({ folder: world.folder })).toBe(4);
  });

  it('is rewritten by the next process, with the line the writer appended kept in place', async () => {
    const { world, damaged, clean } = await openedWithAWriter();
    const written = await textIn({ folder: world.folder, name: MAIN_HISTORY });

    await writeFile(damaged, clean);

    const next = await openHistoryWorld({ root: temp.path(), seed: false });

    await next.upgrading.channels(next.id);

    const lines = (await textIn({ folder: next.folder, name: MAIN_HISTORY })).split('\n');

    expect(await readFormatVersion({ folder: next.folder })).toBe(5);
    expect(lines.filter(Boolean).map((line) => (JSON.parse(line) as { seq: number }).seq)).toEqual([
      0, 1, 2, 3, 4, 5, 6,
    ]);
    expect(lines.at(-2)).toBe(JSON.stringify(WRITTEN));
    expect(await textIn({ folder: next.folder, name: `${MAIN_HISTORY}.before-5` })).toBe(written);
    expect(await leftovers(next.folder)).toEqual([
      `${MAIN_HISTORY}.before-5`,
      `${AGENT_OLD}.before-5`,
    ]);
  });
});

describe('a history that is a symbolic link', () => {
  /** The main history moved out of the conversation and linked back, with its old notices. */
  async function linkedWorld() {
    const world = await openHistoryWorld({ root: temp.path() });
    const target = path.join(temp.path(), 'elsewhere.jsonl');
    const main = path.join(world.folder, MAIN_HISTORY);

    await rename(main, target);
    await symlink(target, main);

    return { world, target, main };
  }

  it('is left alone with the conversation: nothing is written or refused, and the link and its target stay as they were', async () => {
    const { world, target, main } = await linkedWorld();
    const files = conversationFilesOf({ id: world.id, folder: world.folder, store: world.store });
    const step = new HistoryNoticeShapesStep();

    expect(await files.isLink(MAIN_HISTORY)).toBe(true);
    expect(await step.applies(files)).toBe(false);
    expect(await step.satisfied(files)).toBe(false);

    await world.upgrading.channels(world.id);

    expect((await lstat(main)).isSymbolicLink()).toBe(true);
    expect(await readFile(target, 'utf8')).toBe(await fixtureText(MAIN_HISTORY));
    await expectHistory({ folder: world.folder, name: AGENT_OLD, form: 'old' });
    expect(await leftovers(world.folder)).toEqual([]);
    expect(await readFormatVersion({ folder: world.folder })).toBe(4);
    expect(world.events.filter(({ kind }) => kind === 'refused')).toEqual([]);
  });

  it('is refused by the rewrite itself, which would replace the link and leave the target as it was', async () => {
    const { world, target, main } = await linkedWorld();
    const files = conversationFilesOf({ id: world.id, folder: world.folder, store: world.store });

    await expect(
      files.rewriteTextLines({
        name: MAIN_HISTORY,
        backup: `${MAIN_HISTORY}.before-5`,
        change: () => undefined,
      }),
    ).rejects.toThrow();

    expect((await lstat(main)).isSymbolicLink()).toBe(true);
    expect(await readFile(target, 'utf8')).toBe(await fixtureText(MAIN_HISTORY));
    expect(await leftovers(world.folder)).toEqual([]);
  });
});
