import { describe, expect, it, vi } from 'vitest';
import { viewRecord, viewsSnapshot } from '@sheavly/client/testing/views-frames.fake';
import { createUiRuntime } from '@sheavly/ui-runtime/runtime/runtime.helper';
import { BACKEND_TOKEN } from '../../testing/backend-token.constants.js';
import { gatewayClientOf } from '../../testing/gateway-client.fake.js';
import { SCRIPTED_ID } from '../../testing/scripted-channels.fake.js';
import { useLoggedInGateway } from '../../testing/use-gateway-fixture.fake.js';
import { viewFeedOf } from '../view-feed.helper.js';

const gateway = useLoggedInGateway();

describe('the ports through the real gateway', () => {
  it('follows the views over one server-sent stream, with the session and no token in the page', async () => {
    const fixture = gateway.current();
    const snapshot = viewsSnapshot({
      n: 0,
      views: [viewRecord({ key: 'build', rev: 1, content: 'through the gateway' })],
    });

    fixture.backend.handle(({ response }) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);
    });

    const { client, sent } = gatewayClientOf({ fixture, cookie: gateway.cookie() });
    const onFailure = vi.fn();
    const runtime = createUiRuntime({
      feed: viewFeedOf({ client, id: SCRIPTED_ID, onFailure }),
      capabilities: { components: [], surfaces: [] },
    });

    await vi.waitFor(() => expect(runtime.views('transcript')).toHaveLength(1));
    runtime.close();

    const reached = fixture.backend.requests.filter(({ url }) => url.endsWith('/subscribe'));

    expect(reached).toHaveLength(1);
    expect(reached[0]?.method).toBe('QUERY');
    // The gateway added the token and kept the cookie to itself.
    expect(reached[0]?.headers.authorization).toBe(`Bearer ${BACKEND_TOKEN}`);
    expect(reached[0]?.headers.cookie).toBeUndefined();
    // The page sent a cookie and no Authorization, on any request.
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.some((headers) => headers.has('authorization'))).toBe(false);
    expect(onFailure).not.toHaveBeenCalled();
  });
});
