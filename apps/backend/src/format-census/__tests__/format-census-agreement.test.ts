import { describe, expect, it } from 'vitest';
import { ConversationFormatError } from '@sheavly/core/errors/format.errors';
import { openConversationStore } from '@sheavly/storage/conversation-format/open-conversation-store.helper';
import { CENSUS_FORMS } from '../../testing/census-world.constants.js';
import { censusId, useCensusWorld } from '../../testing/census-world.fake.js';
import { scanFormatCensus } from '../scan-format-census.helper.js';

const { workspace, place } = useCensusWorld();

/** What the real chain did to the one conversation: reached the current version, stopped short, or refused it. */
async function chainOutcome(params: { root: string }): Promise<'current' | 'stopped' | 'refused'> {
  const store = openConversationStore({ folder: params.root, onProblem: () => undefined });

  try {
    return (await store.makeCurrent(censusId(1))).current ? 'current' : 'stopped';
  } catch (caughtError) {
    if (caughtError instanceof ConversationFormatError) return 'refused';
    throw caughtError;
  }
}

describe('the census against the real chain, on every form', () => {
  // The census asks the steps' own checks, so it never says a conversation is fine that the chain
  // stops on: where it says stuck the chain does not end current, and where the chain ends current
  // it does not say stuck. (A step that applies may still fail when it is run; that is not asked.)
  it.each(CENSUS_FORMS)('never disagrees about %s', async (form) => {
    const root = await workspace();

    await place({ workspace: root, id: censusId(1), form });

    const counts = await scanFormatCensus(root);
    const outcome = await chainOutcome({ root });

    if (counts.stuck > 0) expect(outcome).not.toBe('current');

    if (outcome === 'current') expect(counts.stuck).toBe(0);

    // A conversation the census could not read is not run, and one it called refused is.
    if (counts.checkFailed > 0) expect(outcome).toBe('refused');
  });

  it('says what the chain does for the forms that stop it: refused for a step that is not optional, opened as it is for the optional one', async () => {
    const outcomes: Record<string, string> = {};

    for (const form of [
      'stream-only-no-index',
      'stream-only-torn',
      'channels-no-tree-no-index',
      'stamped-2-no-tree',
      'damaged-index',
      'index-no-shape',
      'damaged-history',
      'stream-bad-first-line',
    ] as const) {
      const root = await workspace();

      await place({ workspace: root, id: censusId(1), form });

      const counts = await scanFormatCensus(root);

      // A conversation the census counts stuck is one the chain refuses, and the other way round.
      outcomes[form] = await chainOutcome({ root });
      expect(counts.stuck, form).toBe(outcomes[form] === 'refused' ? 1 : 0);
    }

    expect(outcomes).toEqual({
      'stream-only-no-index': 'refused',
      'stream-only-torn': 'refused',
      'channels-no-tree-no-index': 'refused',
      'stamped-2-no-tree': 'refused',
      'damaged-index': 'stopped',
      'index-no-shape': 'stopped',
      'damaged-history': 'refused',
      'stream-bad-first-line': 'refused',
    });
  });
});
