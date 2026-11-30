import { describe, expect, it } from 'vitest';
import { MAX_NODE_ENTRY_BYTES } from '@sheavly/protocol/node/node.constants';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { refusalOf } from '../../testing/node-refusal.fake.js';
import { EntryQuota } from '../entry-quota.service.js';

const NODE = nodeIdSchema.parse('node-1');

describe('EntryQuota', () => {
  it.each([Number.NaN, -1, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY])(
    'refuses a size of %s bytes, and counts nothing for it',
    (bytes) => {
      const quota = new EntryQuota();
      const refusal = refusalOf(() => {
        quota.take({ nodeId: NODE, extension: 'notes', bytes });
      });

      expect(refusal).toMatchObject({ reason: 'entry_quota' });

      // Nothing was written into the counters: a full-size entry still fits exactly once.
      quota.take({ nodeId: NODE, extension: 'notes', bytes: MAX_NODE_ENTRY_BYTES });

      expect(
        refusalOf(() => {
          quota.take({ nodeId: NODE, extension: 'notes', bytes: 1 });
        }),
      ).toMatchObject({ reason: 'entry_quota' });
    },
  );

  it('takes an entry of no bytes', () => {
    const quota = new EntryQuota();

    expect(() => {
      quota.take({ nodeId: NODE, extension: 'notes', bytes: 0 });
    }).not.toThrow();
  });
});
