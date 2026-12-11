import { appendFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAIN_HISTORY } from '../../testing/history-world.constants.js';
import {
  expectHistory,
  fixtureText,
  goldenText,
  identityOf,
  openHistoryWorld,
  textIn,
} from '../../testing/history-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('history-notice-shapes-partial-');
const BACKUP = `${MAIN_HISTORY}.before-5`;
/** A write cut off by a crash: no newline, and a byte that is not UTF-8, which only a raw copy keeps. */
const CUT = Buffer.concat([
  Buffer.from('{"seq":6,"entry":{"role":"user","content":"cut '),
  Buffer.from([0xff]),
]);
const WRITTEN = {
  seq: 6,
  entry: { role: 'user' as const, content: 'Invented line a writer appends' },
};

describe('an old notice in a history that ends in a line cut off', () => {
  it('is rewritten, with the cut-off line copied as the bytes it has and the lines before it mapped', async () => {
    const world = await openHistoryWorld({ root: temp.path() });
    const main = path.join(world.folder, MAIN_HISTORY);

    await appendFile(main, CUT);

    expect(await world.runner.makeCurrent(world.id)).toMatchObject({ to: 5, current: true });
    expect(await readFile(main)).toEqual(
      Buffer.concat([Buffer.from(await goldenText(MAIN_HISTORY)), CUT]),
    );
    expect(await readFile(path.join(world.folder, BACKUP))).toEqual(
      Buffer.concat([Buffer.from(await fixtureText(MAIN_HISTORY)), CUT]),
    );
    expect(await readFormatVersion({ folder: world.folder })).toBe(5);
  });

  it('is trimmed by the writer at its first append, and no later access rewrites the history again', async () => {
    const world = await openHistoryWorld({ root: temp.path() });
    const main = path.join(world.folder, MAIN_HISTORY);

    await appendFile(main, CUT);
    await world.upgrading.channels(world.id);
    await world.upgrading.history({ id: world.id }).append([WRITTEN]);

    const written = await textIn({ folder: world.folder, name: MAIN_HISTORY });
    const identity = await identityOf(main);

    expect(written).toBe(`${await goldenText(MAIN_HISTORY)}${JSON.stringify(WRITTEN)}\n`);

    await world.upgrading.channels(world.id);

    expect(await identityOf(main)).toBe(identity);
    expect(await textIn({ folder: world.folder, name: MAIN_HISTORY })).toBe(written);
  });

  it('is current when it holds no old notice: nothing is written, whatever the cut-off line says', async () => {
    const world = await openHistoryWorld({ root: temp.path() });
    const main = path.join(world.folder, MAIN_HISTORY);
    const current = (await goldenText(MAIN_HISTORY)).split('\n').slice(0, 1).join('\n');

    await writeFile(main, `${current}\n`);
    await appendFile(main, '{"seq":1,"entry":{"role":"notice","notice":{"task":{"id":"t"}}');

    const identity = await identityOf(main);

    await world.upgrading.channels(world.id);

    expect(await identityOf(main)).toBe(identity);
    expect(await readFormatVersion({ folder: world.folder })).toBe(5);
  });
});

describe('a backup that is older than the history it was kept beside', () => {
  it('is kept as it is, and does not fail the check: the history is converted and nothing is refused', async () => {
    const world = await openHistoryWorld({ root: temp.path() });
    const older = `${(await fixtureText(MAIN_HISTORY)).split('\n')[0] ?? ''}\n`;

    await writeFile(path.join(world.folder, BACKUP), older);

    expect(await world.runner.makeCurrent(world.id)).toMatchObject({ to: 5, current: true });
    expect(await textIn({ folder: world.folder, name: BACKUP })).toBe(older);
    await expectHistory({ folder: world.folder, name: MAIN_HISTORY, form: 'new' });
    expect(await readFormatVersion({ folder: world.folder })).toBe(5);
    expect(world.events.filter(({ kind }) => kind === 'refused')).toEqual([]);
  });
});
