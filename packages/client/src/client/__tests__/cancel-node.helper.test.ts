import { describe, expect, it } from 'vitest';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { clientOn, fakeServer } from '../../testing/fake-server.fake.js';

const ID = conversationIdSchema.parse('3b1f9a52-3c5e-4a77-9d64-0e2b7f1c8a99');
const NODE = '9d2f6c1e-5a47-4b1c-8e20-6f3a7b9c0d11';

describe('the typed call cancelNode', () => {
  it.each([[true], [false]])(
    'sends POST /conversations/{id}/nodes/{node}/cancel and returns whether the process exited: %s',
    async (ended) => {
      const server = fakeServer({ cancelNode: () => ({ ended }) });

      await expect(clientOn(server).call('cancelNode', { id: ID, node: NODE })).resolves.toEqual({
        ended,
      });
      expect(server.calls).toEqual([
        { name: 'cancelNode', call: { params: { id: ID, node: NODE }, body: undefined } },
      ]);
    },
  );

  it('surfaces a node that ended as a typed refusal', async () => {
    const server = fakeServer({
      cancelNode: () => ({ refuse: { status: 409, code: 'node_ended' } }),
    });

    await expect(clientOn(server).call('cancelNode', { id: ID, node: NODE })).rejects.toMatchObject(
      { name: 'RefusedError', status: 409, code: 'node_ended' },
    );
  });
});
