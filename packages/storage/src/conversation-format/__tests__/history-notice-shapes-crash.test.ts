import { link, readdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { dyingAt, failingAt } from '../../testing/failing-step.fake.js';
import { AGENT_OLD, MAIN_HISTORY } from '../../testing/history-world.constants.js';
import {
  expectMainHistory,
  expectSettled,
  fixtureText,
  goldenText,
  openHistoryWorld,
  textIn,
} from '../../testing/history-world.fake.js';
import { refusalOf } from '../../testing/format-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import type { FormatPoint } from '../format-upgrade.types.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('history-notice-shapes-crash-');
const STEP = 'history-notice-shapes';
const BACKUP = '.before-5';

/** A new process over what was left: it reaches the end, and then writes nothing. */
async function expectRestartReachesEnd(root: string): Promise<void> {
  const restarted = await openHistoryWorld({ root, seed: false });

  await restarted.runner.makeCurrent(restarted.id);

  for (const name of [MAIN_HISTORY, AGENT_OLD]) {
    expect(await textIn({ folder: restarted.folder, name })).toBe(await goldenText(name));
    expect(await textIn({ folder: restarted.folder, name: `${name}${BACKUP}` })).toBe(
      await fixtureText(name),
    );
  }

  expect(await readFormatVersion({ folder: restarted.folder })).toBe(5);
  expect(
    (await readdir(restarted.folder, { recursive: true })).filter((name) =>
      name.endsWith('.replace'),
    ),
  ).toEqual([]);

  await expectSettled(restarted);
}

/**
 * What a crash at each commit point of one file's rewrite leaves, made by hand: the files on disk
 * for a process that died there, over the fixture. `file` is `history.jsonl`.
 */
const STATES: [string, (folder: string) => Promise<void>][] = [
  ['before the temporary file (nothing is left)', async () => undefined],
  [
    'while the temporary file is written (part of it is there)',
    async (folder) => writeFile(path.join(folder, `${MAIN_HISTORY}.replace`), '{"seq":0,"entry":'),
  ],
  [
    'after the temporary file is written and made durable (the whole of it is there)',
    async (folder) =>
      writeFile(path.join(folder, `${MAIN_HISTORY}.replace`), await goldenText(MAIN_HISTORY)),
  ],
  [
    'after the original was given its second name, before the rename',
    async (folder) => {
      await writeFile(path.join(folder, `${MAIN_HISTORY}.replace`), await goldenText(MAIN_HISTORY));
      await link(path.join(folder, MAIN_HISTORY), path.join(folder, `${MAIN_HISTORY}${BACKUP}`));
    },
  ],
  [
    'after the rename, before the next history and the version (the history is the new one)',
    async (folder) => {
      await link(path.join(folder, MAIN_HISTORY), path.join(folder, `${MAIN_HISTORY}${BACKUP}`));
      await writeFile(path.join(folder, `${MAIN_HISTORY}.next`), await goldenText(MAIN_HISTORY));
      await rename(path.join(folder, `${MAIN_HISTORY}.next`), path.join(folder, MAIN_HISTORY));
    },
  ],
];

describe.each(STATES)('a process that died %s', (_name, leave) => {
  it('leaves the old file or a whole new one, and the next process reaches the end', async () => {
    const world = await openHistoryWorld({ root: temp.path() });

    await leave(world.folder);

    const text = await textIn({ folder: world.folder, name: MAIN_HISTORY });

    expect([await fixtureText(MAIN_HISTORY), await goldenText(MAIN_HISTORY)]).toContain(text);
    await expectRestartReachesEnd(temp.path());
  });
});

/** What is on disk at each point of the runner: the history old or new, and the version the file says. */
const POINTS: [string, FormatPoint, 'old' | 'new', number][] = [
  ['before the step runs', 'before_run', 'old', 4],
  ['after the histories are replaced, before the check', 'before_verify', 'new', 4],
  ['after the check, before the version moves', 'before_version', 'new', 4],
  ['just after the version moved', 'after_version', 'new', 5],
];

/** The conversation of a process that died at `point` of the step: the run was started and stopped there. */
async function worldThatDiedAt(point: FormatPoint) {
  const death = dyingAt({ point, step: STEP });
  const world = await openHistoryWorld({ root: temp.path(), hook: death.hook });

  void world.runner.makeCurrent(world.id);
  await death.reached;

  return world;
}

/** What the disk holds after the death, and that the next process reaches the end from it. */
async function expectDeathLeavesWhole(params: {
  point: FormatPoint;
  form: 'old' | 'new';
  version: number;
}): Promise<void> {
  const { folder } = await worldThatDiedAt(params.point);

  await expectMainHistory({ folder, form: params.form });
  expect(await readFormatVersion({ folder })).toBe(params.version);
  await expectRestartReachesEnd(temp.path());
}

describe.each(POINTS)('a process that dies %s', (_name, point, form, version) => {
  it('leaves the histories whole, and the next process reaches the end', async () => {
    await expectDeathLeavesWhole({ point, form, version });
  });
});

describe.each(POINTS.filter(([, point]) => point !== 'after_version'))(
  'a step that fails %s',
  (_name, point, form) => {
    it('refuses the conversation, leaves whole histories at version 4, and the next run reaches the end', async () => {
      const world = await openHistoryWorld({
        root: temp.path(),
        hook: failingAt({ point, step: STEP }),
      });

      expect((await refusalOf(world.upgrading.channels(world.id))).format).toBe('upgrade_failed');
      await expectMainHistory({ folder: world.folder, form });
      expect(await readFormatVersion({ folder: world.folder })).toBe(4);
      await expectRestartReachesEnd(temp.path());
    });
  },
);
