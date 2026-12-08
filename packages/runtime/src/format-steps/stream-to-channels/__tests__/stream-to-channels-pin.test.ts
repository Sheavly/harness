import { describe, expect, it } from 'vitest';
import { hashOfStep, specifiersOfStep } from '../../../testing/step-folder.fake.js';

const STEP = 'stream-to-channels';

/**
 * The hash of the step's folder. The step wraps the live builder, so the builder's output is pinned
 * by the golden output in storage's fixtures test; what this pins is the step itself. A change to
 * a file of the folder fails here, and the author then reads the step's header (freeze on demand)
 * and decides: a copy of what the step reads or writes goes into the folder before the live code
 * moves on, and this hash and the golden output are updated together with a reason.
 */
const PINNED_HASH = 'b9d42cca296f74fee3fb6ccc1229566ec3720335d0125b838b4299a4b407f20f';

describe('the stream to channels step folder', () => {
  it('is the content that was committed', async () => {
    expect(await hashOfStep(STEP)).toBe(PINNED_HASH);
  });

  it('imports no current schema: no validator or legacy-stream module of another folder', async () => {
    const refused = (await specifiersOfStep(STEP)).filter(
      ({ from }) =>
        !from.startsWith('./') &&
        (/\.validator(\.js)?$/.test(from) || /legacy-stream\.(validator|types)/.test(from)),
    );

    expect(refused).toEqual([]);
  });

  it('may import the live builder and its tally, and the contract types, and nothing else of the runtime', async () => {
    const live = (await specifiersOfStep(STEP))
      .map(({ from }) => from)
      .filter((from) => from.startsWith('../'));

    expect(new Set(live)).toEqual(
      new Set([
        '../../migration/pre-channel/pre-channel-builder.service.js',
        '../../migration/pre-channel/pre-channel-report.types.js',
        '../../migration/pre-channel/pre-channel-skipped.service.js',
      ]),
    );
  });
});
