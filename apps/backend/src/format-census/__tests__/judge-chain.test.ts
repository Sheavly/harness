import { describe, expect, it } from 'vitest';
import type { ConversationFiles, FormatStep } from '@sheavly/core/store/format.types';
import { censusId, useCensusWorld } from '../../testing/census-world.fake.js';
import { CensusWriteRefusedError } from '../format-census.errors.js';
import { judgeChain } from '../judge-chain.helper.js';
import { readOnlyFilesOf } from '../read-only-files.helper.js';
import { ReadOnlyConversationStore } from '../read-only-store.service.js';

const { workspace, place } = useCensusWorld();

/** The read-only files of an empty conversation, which is all the steps below need to be asked. */
async function filesOfAConversation(): Promise<ConversationFiles> {
  const root = await workspace();
  const id = censusId(1);
  const folder = await place({ workspace: root, id, form: 'empty' });

  return readOnlyFilesOf({ id, folder, store: new ReadOnlyConversationStore(root) });
}

type Questions = {
  applies?: boolean | 'throws' | 'writes';
  satisfied?: boolean;
  optional?: true;
};

/** A step `name` of the chain, in place `from`, that answers as `questions` say and notes each question in `asked`. */
function stepAnswering(params: {
  name: string;
  from: number;
  questions?: Questions;
  asked?: string[];
}): FormatStep {
  const { name, from, questions = {}, asked = [] } = params;
  const { applies = false, satisfied = false, optional } = questions;

  return {
    name,
    from,
    to: from + 1,
    ...(optional && { optional }),
    applies: async (files) => {
      asked.push(`${name}.applies`);

      if (applies === 'throws') throw new TypeError('the check failed');

      if (applies === 'writes') await files.replaceJsonDocument({ name: 'index.json', value: {} });

      return applies === true;
    },
    satisfied: async () => {
      asked.push(`${name}.satisfied`);

      return satisfied;
    },
    run: async () => undefined,
    verify: async () => true,
  };
}

describe('the verdict on a chain the census asks', () => {
  it('stops at the first step that applies to nothing and is not satisfied', async () => {
    const files = await filesOfAConversation();
    const asked: string[] = [];
    const steps = [
      stepAnswering({ name: 'first', from: 0, questions: { satisfied: true }, asked }),
      stepAnswering({ name: 'second', from: 1, asked }),
      stepAnswering({ name: 'third', from: 2, asked }),
    ];

    expect(await judgeChain({ steps, from: 0, files })).toEqual({
      state: 'stuck',
      step: 1,
      unjudged: false,
    });
    expect(asked).toEqual([
      'first.applies',
      'first.satisfied',
      'second.applies',
      'second.satisfied',
    ]);
  });

  it('starts at the conversation’s version, and asks nothing of the steps before it', async () => {
    const files = await filesOfAConversation();
    const asked: string[] = [];
    const steps = [
      stepAnswering({ name: 'first', from: 0, asked }),
      stepAnswering({ name: 'second', from: 1, questions: { applies: true }, asked }),
    ];

    expect(await judgeChain({ steps, from: 1, files })).toEqual({
      state: 'clear',
      unjudged: false,
    });
    expect(asked).toEqual(['second.applies']);
  });

  it('does not count as having its input a step it could not ask: one after a step to run that is not known to read its own files', async () => {
    const files = await filesOfAConversation();
    const asked: string[] = [];
    // The sixth step blocks the chain if it is asked, and is not named as reading its own files.
    const steps = [
      stepAnswering({ name: 'first', from: 0, questions: { applies: true }, asked }),
      stepAnswering({ name: 'a-new-step', from: 1, asked }),
    ];
    const verdict = await judgeChain({ steps, from: 0, files, readingOwnFiles: [] });

    expect(verdict).toEqual({ state: 'clear', unjudged: true });
    expect(asked).toEqual(['first.applies']);
  });

  it('asks such a step when no step before it is to run, and it stops the chain there', async () => {
    const files = await filesOfAConversation();
    const steps = [
      stepAnswering({ name: 'first', from: 0, questions: { satisfied: true } }),
      stepAnswering({ name: 'a-new-step', from: 1 }),
    ];

    expect(await judgeChain({ steps, from: 0, files, readingOwnFiles: [] })).toEqual({
      state: 'stuck',
      step: 1,
      unjudged: false,
    });
  });

  it('asks a step that reads its own files even after a step that is to run', async () => {
    const files = await filesOfAConversation();
    const steps = [
      stepAnswering({ name: 'first', from: 0, questions: { applies: true } }),
      stepAnswering({ name: 'reads-its-own', from: 1 }),
    ];

    expect(await judgeChain({ steps, from: 0, files, readingOwnFiles: ['reads-its-own'] })).toEqual(
      {
        state: 'stuck',
        step: 1,
        unjudged: false,
      },
    );
  });

  it('takes a check that throws as the runner does: refused for a step, left at its version for an optional one', async () => {
    const files = await filesOfAConversation();
    const refusing = [stepAnswering({ name: 'first', from: 0, questions: { applies: 'throws' } })];
    const optional = [
      stepAnswering({ name: 'first', from: 0, questions: { applies: 'throws', optional: true } }),
    ];

    expect(await judgeChain({ steps: refusing, from: 0, files })).toEqual({
      state: 'check_failed',
      step: 0,
      unjudged: false,
    });
    expect(await judgeChain({ steps: optional, from: 0, files })).toEqual({
      state: 'optional_skipped',
      step: 0,
      unjudged: false,
    });
  });

  it('leaves a step that is optional and has nothing to read open at its version, as the runner does, and refuses one that is not', async () => {
    const files = await filesOfAConversation();
    const blocked = (optional: boolean) => [
      stepAnswering({
        name: 'first',
        from: 0,
        questions: {
          applies: false,
          satisfied: false,
          ...(optional && { optional: true as const }),
        },
      }),
    ];

    expect(await judgeChain({ steps: blocked(false), from: 0, files })).toMatchObject({
      state: 'stuck',
    });
    expect(await judgeChain({ steps: blocked(true), from: 0, files })).toMatchObject({
      state: 'optional_skipped',
    });
  });

  it('ends the run, and is not counted, when a check tries to write', async () => {
    const files = await filesOfAConversation();
    const steps = [stepAnswering({ name: 'first', from: 0, questions: { applies: 'writes' } })];

    await expect(judgeChain({ steps, from: 0, files })).rejects.toBeInstanceOf(
      CensusWriteRefusedError,
    );
  });
});
