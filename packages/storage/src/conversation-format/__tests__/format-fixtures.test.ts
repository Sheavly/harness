import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { filesOf, snapshotOf } from '../../testing/channel-migration.fake.js';
import { collect } from '../../testing/collect.fake.js';
import {
  fixturesFolder,
  hashOfFolder,
  listFixtures,
  placeFixture,
} from '../../testing/format-fixture.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FileConversationStore } from '../../conversation-store/conversation-store.service.js';
import { FORMAT_STEPS, FORMAT_VERSION } from '../format-steps.helper.js';
import { FormatRunner } from '../format-runner.service.js';

const temp = useTempFolder('format-fixtures-');

/**
 * The hash of each fixture, by `v<n>/<name>`: a fixture is committed once and never regenerated,
 * since a fixture that follows the code proves nothing about the earlier form it stands for. A
 * fixture whose bytes change fails here; a new one is pinned here when it is added.
 */
const PINNED = new Map([
  ['v0/current-form', 'db1a23e0ad50f1a5f883ba6244c878c16df1e780b54c42ce45029da5c4a5ffe0'],
  ['v0/old-shapes', '3927828d231a5c77182a0d294a4baeffe8592e8dff7f81c20afee81fc492bf5b'],
  ['v0/stream-only', '287d9fea7c122176851f280363d23a65e3e9e3daf73d431d66953c4383114cb9'],
  ['v1/damaged-tree', 'd6ba872ea62510f57ae3adb6ce4d0c739997c2196c2062e839f97838c9739768'],
  ['v1/empty-stream', '0efd26ecddf97a21a8f464859c211288c77f1c381bac07c5ceda7a9d243a6f75'],
  ['v1/half-form', '1f8a1e8be41fe717c397f98dde902fc269ba55a06fe310211f99cf2ba7f6009b'],
  ['v1/channels-no-tree', 'ceb26e7cc28766a10e3ce7a450bb2274f4018dd16798194bd44f357e098d42a6'],
  ['v2/event-form-agents', '13b3b5b9a43be6d60f9bcf4e1e596694d65d8f63cb43fdab6dedcb91b298b7b1'],
  ['v3/old-index', '04c7695a0b47ac2e95a7fce29736d68a9842efde0e61d1842b9782a83e16c925'],
  ['v4/old-notices', 'ff43651b9b4f09c86871c597877f9b99870b99178bf70546f90afb34c2e094ad'],
]);

/**
 * The version the detector places each fixture at, by `v<n>/<name>`, when it has no version file.
 * A fixture holds the form it stands for: `current-form` has channels and a tree, so it reads as
 * version 2 and only the last steps look at it. `old-index` has a tree and an index that holds
 * `mode`, so it reads as 2 too (a tree is evidence enough), and the last step rewrites the index.
 * `old-notices` carries a `format.json` of 4, so only the last step looks at it, and rewrites its
 * histories.
 */
const STARTS = new Map([
  ['v0/current-form', 2],
  ['v0/old-shapes', 0],
  ['v0/stream-only', 0],
  ['v1/half-form', 3],
  ['v1/channels-no-tree', 1],
  ['v2/event-form-agents', 2],
  ['v3/old-index', 2],
  ['v4/old-notices', 4],
]);

/**
 * What a step leaves in a conversation's folder while it runs: none may be left behind. The
 * originals the item model step keeps (`channels.before-items`) are kept on purpose, not left.
 */
const LEFTOVER = /(\.replace|\.tmp|\.migrating\.json|\.importing|\.adding)(\/|$)/;

async function lineCount(file: string): Promise<number> {
  return (await readFile(file, 'utf8')).split('\n').filter(Boolean).length;
}

/**
 * The fixtures that do not end whole in the current form, so the checks below do not fit them:
 * `damaged-tree` keeps a tree that is not readable, and `empty-stream` is refused as not current.
 * `format-stream-forms.test.ts` holds what the chain does with each.
 */
const ENDS_OTHERWISE = new Set(['damaged-tree', 'empty-stream']);

describe.each(listFixtures().filter(({ name }) => !ENDS_OTHERWISE.has(name)))(
  'the fixture v$version/$name',
  (fixture) => {
    /** The fixture copied into a store, and a runner over it with the shipped steps. */
    async function open() {
      const placed = await placeFixture({ fixture, root: temp.path() });
      const problems: string[] = [];
      const store = new FileConversationStore({
        folder: temp.path(),
        onProblem: ({ message }) => problems.push(message),
      });
      const runner = new FormatRunner({ store, conversations: placed.conversations });

      return { ...placed, store, runner, problems };
    }

    it('is the bytes that were committed', async () => {
      expect(await hashOfFolder(fixture.folder)).toBe(
        PINNED.get(`v${String(fixture.version)}/${fixture.name}`),
      );
    });

    it('runs through the chain to the version this program reads', async () => {
      const { id, runner } = await open();

      const from = STARTS.get(`v${String(fixture.version)}/${fixture.name}`);

      expect(await runner.makeCurrent(id)).toMatchObject({
        from,
        to: FORMAT_VERSION,
        steps: FORMAT_VERSION - (from ?? NaN),
      });
    });

    it('reads whole under the current strict schemas: every line is a record, none is skipped', async () => {
      const { id, store, runner, problems, folder } = await open();

      await runner.makeCurrent(id);

      expect((await store.list()).map((each) => each.id)).toEqual([id]);
      expect(problems).toEqual([]);
      expect((await collect(store.history({ id }).read())).length).toBe(
        await lineCount(path.join(folder, 'history.jsonl')),
      );

      const agents = path.join(folder, 'agents');

      // A history the step rewrote has its original beside it (`.before-5`), which is no history.
      const histories = (existsSync(agents) ? await readdir(agents) : []).filter((name) =>
        name.endsWith('.history.jsonl'),
      );

      for (const name of histories) {
        const session = sessionIdSchema.parse(name.replace('.history.jsonl', ''));

        expect((await collect(store.history({ id, session }).read())).length).toBe(
          await lineCount(path.join(folder, 'agents', name)),
        );
      }

      for (const channel of await store.channels(id)) {
        expect((await collect(store.channel({ id, channel }).read())).length).toBe(
          await lineCount(path.join(folder, 'channels', `${channel}.jsonl`)),
        );
      }
    });

    it('leaves no marker, staging folder or temporary file behind', async () => {
      const { id, runner, folder } = await open();

      await runner.makeCurrent(id);

      expect((await filesOf(folder)).filter((name) => LEFTOVER.test(name))).toEqual([]);
      // Only a conversation with agent channels in the earlier form has originals to keep.
      expect((await readdir(folder)).includes('channels.before-items')).toBe(
        fixture.name === 'event-form-agents',
      );
    });

    it('is written by a second run not at all', async () => {
      const { id, runner, folder } = await open();

      await runner.makeCurrent(id);

      const settled = await snapshotOf(folder);

      expect(await runner.makeCurrent(id)).toMatchObject({ steps: 0 });
      expect(await snapshotOf(folder)).toEqual(settled);
    });

    it.runIf(fixture.name === 'current-form')(
      'is written by the run only as its version file, when it is already in the form this program reads',
      async () => {
        const { id, runner, folder } = await open();
        const before = await snapshotOf(fixture.folder);

        await runner.makeCurrent(id);

        expect({ ...(await snapshotOf(folder)), 'format.json': '' }).toEqual({
          ...before,
          'format.json': '',
        });
      },
    );
  },
);

describe('the fixtures as a set', () => {
  it.each(listFixtures().filter(({ name }) => ENDS_OTHERWISE.has(name)))(
    'are the bytes that were committed, also for v$version/$name, which the checks above skip',
    async (fixture) => {
      expect(await hashOfFolder(fixture.folder)).toBe(
        PINNED.get(`v${String(fixture.version)}/${fixture.name}`),
      );
    },
  );

  it('are pinned: each one found is pinned, and each pin names one found', () => {
    const found = listFixtures().map(({ version, name }) => `v${String(version)}/${name}`);

    expect(found.toSorted()).toEqual([...PINNED.keys()].toSorted());
  });

  it('have a fixture for every step: the form a step reads is frozen', () => {
    for (const step of FORMAT_STEPS) {
      const folder = path.join(fixturesFolder(), `v${String(step.from)}`);

      expect(existsSync(folder), `no fixture of version ${String(step.from)}`).toBe(true);
      expect(listFixtures().some(({ version }) => version === step.from)).toBe(true);
    }
  });

  it('are of a version this program knows how to read', () => {
    for (const { version } of listFixtures()) expect(version).toBeLessThanOrEqual(FORMAT_VERSION);
  });

  it('have one for the form before versions, which every step chain starts from', () => {
    expect(listFixtures().some(({ version }) => version === 0)).toBe(true);
  });
});
