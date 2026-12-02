import { describe, expectTypeOf, it } from 'vitest';
import type { NodeIds } from '../node-ids.service.js';
import type { NodeChannelStorage } from '../nodes.types.js';

type Reopened = Extract<NodeChannelStorage, { reopened: true }>;
type New = Exclude<NodeChannelStorage, Reopened>;

describe('the storage a conversation hands its node channels', () => {
  it('needs the node counter its store left when the conversation is reopened', () => {
    expectTypeOf<Reopened['ids']>().toEqualTypeOf<NodeIds>();
  });

  it('may leave the counter out for a new conversation, whose ids start at 1', () => {
    expectTypeOf<New['ids']>().toEqualTypeOf<NodeIds | undefined>();
    expectTypeOf<New['reopened']>().toEqualTypeOf<false | undefined>();
  });
});
