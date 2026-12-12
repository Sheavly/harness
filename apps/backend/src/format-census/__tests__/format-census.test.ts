import { describe, expect, it } from 'vitest';
import { FORMAT_STEPS } from '@sheavly/storage/conversation-format/format-steps.helper';
import { CENSUS_FORMS } from '../../testing/census-world.constants.js';
import { censusId, useCensusWorld } from '../../testing/census-world.fake.js';
import type { CensusForm } from '../../testing/census-world.types.js';
import { STEPS_READING_OWN_FILES } from '../format-census.constants.js';
import { scanFormatCensus } from '../scan-format-census.helper.js';

const { workspace, place } = useCensusWorld();

/** One conversation of each form in one workspace; the id is the form's place in the list. */
async function everyForm(options: { liveForm?: CensusForm } = {}) {
  const root = await workspace();

  for (const [index, form] of CENSUS_FORMS.entries()) {
    await place({
      workspace: root,
      id: censusId(index + 1),
      form,
      ...(form === options.liveForm && { ageMs: 0 }),
    });
  }

  return root;
}

const idOfForm = (form: CensusForm) => censusId(CENSUS_FORMS.indexOf(form) + 1);

describe('the format census over one conversation of each form', () => {
  it('counts the conversations per version, stamped and inferred apart', async () => {
    const counts = await scanFormatCensus(await everyForm());

    expect(counts.latest).toBe(FORMAT_STEPS.length);
    // The conversation whose history is a link is counted apart, not read.
    expect(counts.conversations).toBe(CENSUS_FORMS.length - 1);
    expect(counts.versions).toEqual([
      { version: 0, stamped: 0, inferred: 4 },
      { version: 1, stamped: 0, inferred: 2 },
      { version: 2, stamped: 1, inferred: 4 },
      { version: 3, stamped: 2, inferred: 1 },
      { version: 4, stamped: 1, inferred: 0 },
      { version: 5, stamped: 1, inferred: 1 },
      { version: 99, stamped: 1, inferred: 0 },
    ]);
    expect(counts).toMatchObject({ current: 2, below: 15, newer: 1, unreadableVersionFile: 1 });
  });

  it('counts the ones a real step’s own check says the chain stops at, by the step', async () => {
    const counts = await scanFormatCensus(await everyForm());

    expect(counts).toMatchObject({ stuck: 8, pending: 7, checkFailed: 1, optionalSkipped: 0 });
    expect(counts.stuckBefore).toEqual([
      { step: 'stream-to-channels', count: 3 },
      { step: 'tree-for-channels', count: 1 },
      { step: 'item-model-for-agent-channels', count: 1 },
      { step: 'index-effort', count: 2 },
      { step: 'history-notice-shapes', count: 1 },
    ]);
    expect(new Set(counts.stuckIds)).toEqual(
      new Set(
        (
          [
            'stream-only-no-index',
            'stream-only-torn',
            'stream-bad-first-line',
            'channels-no-tree-no-index',
            'stamped-2-no-tree',
            'damaged-index',
            'index-no-shape',
            'damaged-history',
          ] as const
        ).map(idOfForm),
      ),
    );
  });

  it('counts an index in no known shape, a damaged history line and a stream whose first line is no entry as stuck, which a look at the names would not', async () => {
    const root = await workspace();

    for (const [index, form] of (
      ['index-no-shape', 'damaged-history', 'stream-bad-first-line'] as const
    ).entries()) {
      await place({ workspace: root, id: censusId(index + 1), form });
    }

    expect(await scanFormatCensus(root)).toMatchObject({
      stuck: 3,
      pending: 0,
      stuckBefore: [
        { step: 'stream-to-channels', count: 1 },
        { step: 'index-effort', count: 1 },
        { step: 'history-notice-shapes', count: 1 },
      ],
    });
  });

  it('counts a conversation that has a step still to run as pending, and says that the steps after it that read what it makes were not asked', async () => {
    const counts = await scanFormatCensus(await everyForm());

    // A stream only, and channels with no tree: the tree and the item steps come after a step to run.
    expect(counts.unjudged).toBe(2);
    expect(counts.notChecked.join(' ')).toContain('a step and the check of its result');
  });

  it('counts the conversations with no usable tree, with a stream, and the half forms', async () => {
    const counts = await scanFormatCensus(await everyForm());

    expect(counts).toMatchObject({
      withStream: 9,
      noUsableTree: 13,
      noUsableTreeWithStream: 8,
      noUsableTreeWithChannels: 6,
      noUsableTreeNothingElse: 3,
      halfForms: 2,
    });
  });

  it('counts a conversation whose history is a link apart, with a closed code, and never follows it', async () => {
    const counts = await scanFormatCensus(await everyForm());

    expect(counts).toMatchObject({
      unreadable: 1,
      unreadableCodes: [{ code: 'SYMLINK', count: 1 }],
      unreadableIds: [idOfForm('linked-history')],
    });
  });

  it('counts a conversation whose newest file is under ten minutes old as live, and judges nothing by it', async () => {
    const quiet = await scanFormatCensus(await everyForm());
    const busy = await scanFormatCensus(await everyForm({ liveForm: 'stream-only' }));

    expect(quiet.live).toBe(0);
    expect(busy).toMatchObject({ ...quiet, live: 1 });
  });

  it('lists no more than the cap of stuck ids and says how many there are', async () => {
    const root = await workspace();

    for (let n = 1; n <= 25; n += 1) {
      await place({ workspace: root, id: censusId(n), form: 'stream-only-no-index' });
    }

    const counts = await scanFormatCensus(root);

    expect(counts.stuck).toBe(25);
    expect(counts.stuckIds).toHaveLength(20);
  });
});

describe('the chain the census asks', () => {
  // A step added or renamed fails this on purpose: whether it reads files no earlier step writes
  // (so it can be asked while an earlier one is still to run) is decided for each step by hand.
  it('still has exactly the five steps whose reads were decided, in this order', () => {
    expect(FORMAT_STEPS.map(({ name }) => name)).toEqual([
      'stream-to-channels',
      'tree-for-channels',
      'item-model-for-agent-channels',
      'index-effort',
      'history-notice-shapes',
    ]);
  });

  it('names, as reading their own files, steps the chain has', () => {
    const names = FORMAT_STEPS.map(({ name }) => name);

    expect(STEPS_READING_OWN_FILES.every((name) => names.includes(name))).toBe(true);
  });
});
