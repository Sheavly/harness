import { appendFile, mkdir, rmdir, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { snapshotOf } from '../../testing/channel-migration.fake.js';
import { refusalOf } from '../../testing/format-world.fake.js';
import {
  AGENT_CURRENT,
  AGENT_OLD,
  HISTORIES,
  MAIN_HISTORY,
} from '../../testing/history-world.constants.js';
import {
  expectHistory,
  fixtureText,
  openHistoryWorld,
  textIn,
} from '../../testing/history-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { conversationFilesOf } from '../conversation-files.helper.js';
import {
  FAILED_UPGRADE_MEMORY_MS,
  MAX_EVIDENCE_AGENT_HISTORIES,
} from '../format-chain.constants.js';
import { readFormatVersion } from '../format-version.helper.js';
import { readUpgradeEvidence } from '../upgrade-evidence.helper.js';

const temp = useTempFolder('history-notice-shapes-failure-');
const clock = useFixedClock();
const STEP = 'history-notice-shapes';

type World = Awaited<ReturnType<typeof openHistoryWorld>>;

/** A world, and a count of the times the step is run. */
async function countedWorld(name: string) {
  const runs: string[] = [];
  const world = await openHistoryWorld({
    root: path.join(temp.path(), name),
    hook: ({ point, step }) => {
      if (point === 'before_run' && step === STEP) runs.push(step);
    },
  });

  return { world, runs };
}

/** The write cannot be made: its temporary file's name is taken by a folder, which cannot be removed as a file. */
async function blockTheWrite(params: { world: World; name: string }): Promise<string> {
  const blocker = path.join(params.world.folder, `${params.name}.replace`);

  await mkdir(blocker);

  return blocker;
}

/** The conversation is at version 5, and the sub-agent history that had an old notice is rewritten. */
async function expectConverted(world: World): Promise<void> {
  expect(await readFormatVersion({ folder: world.folder })).toBe(5);
  await expectHistory({ folder: world.folder, name: AGENT_OLD, form: 'new' });
}

describe('a history that cannot be rewritten', () => {
  it('refuses the conversation as an upgrade that failed, which stays at version 4 with every history as it was', async () => {
    const { world } = await countedWorld('refused');

    await blockTheWrite({ world, name: MAIN_HISTORY });

    const before = await snapshotOf(world.folder);
    const refusal = await refusalOf(world.upgrading.channels(world.id));

    expect(refusal.format).toBe('upgrade_failed');
    expect(await readFormatVersion({ folder: world.folder })).toBe(4);
    expect(await snapshotOf(world.folder)).toEqual(before);
    expect(world.events).toEqual([{ kind: 'refused', id: world.id, reason: 'upgrade_failed' }]);
  });

  it('is attempted once however often the conversation is asked for, and told once', async () => {
    const { world, runs } = await countedWorld('polled');

    await blockTheWrite({ world, name: MAIN_HISTORY });

    for (let access = 0; access < 50; access += 1) {
      await refusalOf(world.upgrading.channels(world.id));
    }

    expect(runs).toHaveLength(1);
    expect(world.events).toHaveLength(1);
  });

  it('is rewritten and stamped 5 at the next access once the memory has expired', async () => {
    const { world, runs } = await countedWorld('expired');
    const blocker = await blockTheWrite({ world, name: MAIN_HISTORY });

    await refusalOf(world.upgrading.channels(world.id));
    await rmdir(blocker);
    await refusalOf(world.upgrading.channels(world.id));
    expect(runs).toHaveLength(1);

    clock.advance(FAILED_UPGRADE_MEMORY_MS);
    await world.upgrading.channels(world.id);

    expect(runs).toHaveLength(2);
    await expectConverted(world);
  });

  it('is tried again when a sub-agent history is touched, without waiting for the memory', async () => {
    const { world, runs } = await countedWorld('touched');
    const blocker = await blockTheWrite({ world, name: MAIN_HISTORY });

    await refusalOf(world.upgrading.channels(world.id));
    await rmdir(blocker);

    const touched = path.join(world.folder, AGENT_CURRENT);

    const seconds = (clock.at + 5000) / 1000;

    await utimes(touched, seconds, seconds);
    await world.upgrading.channels(world.id);

    expect(runs).toHaveLength(2);
    expect(await readFormatVersion({ folder: world.folder })).toBe(5);
  });

  it('leaves the history it had rewritten whole when a later one fails, and the next run finishes the rest', async () => {
    const { world, runs } = await countedWorld('second');
    const blocker = await blockTheWrite({ world, name: AGENT_OLD });

    await refusalOf(world.upgrading.channels(world.id));

    await expectHistory({ folder: world.folder, name: MAIN_HISTORY, form: 'new' });
    await expectHistory({ folder: world.folder, name: AGENT_OLD, form: 'old' });
    expect(await readFormatVersion({ folder: world.folder })).toBe(4);

    await rmdir(blocker);
    await world.upgrading.channels(world.id);

    expect(runs).toHaveLength(2);
    await expectConverted(world);
  });

  it('is the evidence of the sub-agents histories, each with its size and time, and a count past the cap', async () => {
    const { world } = await countedWorld('evidence');
    const evidence = await readUpgradeEvidence(world.folder);

    expect(evidence).toMatch(
      /\|agents:[^|]*\.history\.jsonl=\d+:\d+,[^|]*\.history\.jsonl=\d+:\d+$/,
    );
    expect(evidence).not.toContain('before-5');
  });

  it('lists the first MAX_EVIDENCE_AGENT_HISTORIES sub-agent histories and counts the rest', async () => {
    const { world } = await countedWorld('capped');
    const extra = MAX_EVIDENCE_AGENT_HISTORIES + 2;

    for (let index = 0; index < extra; index += 1) {
      await writeFile(
        path.join(world.folder, 'agents', `${String(index).padStart(4, '0')}.history.jsonl`),
        '',
      );
    }

    const evidence = await readUpgradeEvidence(world.folder);
    const agents = evidence.split('|agents:')[1] ?? '';

    expect(agents.split(',')).toHaveLength(MAX_EVIDENCE_AGENT_HISTORIES + 1);
    expect(agents.endsWith(',+4')).toBe(true);
  });
});

describe('a history that is written while it is rewritten', () => {
  it('is not replaced: the file keeps the line written meanwhile, no backup is made and no temporary file is left', async () => {
    const { world } = await countedWorld('appended');
    const files = conversationFilesOf({ id: world.id, folder: world.folder, store: world.store });
    const file = path.join(world.folder, MAIN_HISTORY);
    const meanwhile = '{"seq":6,"entry":{"role":"user","content":"written meanwhile"}}\n';
    let first = true;

    await expect(
      files.rewriteTextLines({
        name: MAIN_HISTORY,
        backup: `${MAIN_HISTORY}.before-5`,
        change: () => {
          if (first) void appendFile(file, meanwhile);
          first = false;

          return undefined;
        },
      }),
    ).rejects.toThrow();

    expect(await textIn({ folder: world.folder, name: MAIN_HISTORY })).toBe(
      `${await fixtureText(MAIN_HISTORY)}${meanwhile}`,
    );
    expect(await files.exists(`${MAIN_HISTORY}.replace`)).toBe(false);
    expect(await files.exists(`${MAIN_HISTORY}.before-5`)).toBe(false);
  });

  it('copies a last line that is cut off as the bytes it has, without a newline, and does not ask about it', async () => {
    const { world } = await countedWorld('cut');
    const files = conversationFilesOf({ id: world.id, folder: world.folder, store: world.store });
    const asked: string[] = [];

    await appendFile(path.join(world.folder, MAIN_HISTORY), '{"seq":6');
    await files.rewriteTextLines({
      name: MAIN_HISTORY,
      backup: `${MAIN_HISTORY}.before-5`,
      change: (text) => {
        asked.push(text);

        return undefined;
      },
    });

    expect(asked).toHaveLength(6);
    expect(await textIn({ folder: world.folder, name: MAIN_HISTORY })).toBe(
      `${await fixtureText(MAIN_HISTORY)}{"seq":6`,
    );
    expect(await files.exists(`${MAIN_HISTORY}.replace`)).toBe(false);
    expect(HISTORIES).toContain(MAIN_HISTORY);
  });
});
