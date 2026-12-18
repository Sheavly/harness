import type { ServerResponse } from 'node:http';
import { describe, expect, it } from 'vitest';
import { approvalIdSchema } from '@sheavly/protocol/approval/approval.validator';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { actionInvocationSchema } from '@sheavly/protocol/view/view.validator';
import { securityHeaders } from '../../security-headers/security-headers.utils.js';
import { ROUTE_ACCESS } from '../../route-access/route-access.constants.js';
import { gatewayClientOf } from '../../testing/gateway-client.fake.js';
import { bytesOfKind } from '../../testing/image-bytes.fake.js';
import { SCRIPTED_ID } from '../../testing/scripted-channels.fake.js';
import { useLoggedInGateway } from '../../testing/use-gateway-fixture.fake.js';
import { actionPortOf } from '../action-port.helper.js';
import { attachmentLoaderOf } from '../attachment-loader.helper.js';

const gateway = useLoggedInGateway();
const signal = new AbortController().signal;
const REF = attachmentRefSchema.parse('7d3f1c52-4a0e-4f64-9c1b-2f6a8e0b5d31');
const NODE = nodeIdSchema.parse('agent-1');
const PNG = bytesOfKind({ kind: 'png', length: 64 });
const CONVERSATION = `/conversations/${SCRIPTED_ID}`;

/** What the backend answers on the routes that answer something; every other route answers 204. */
const ANSWERS: Record<string, { status: number; body: unknown }> = {
  '/extensions/build/save': { status: 200, body: { saved: true } },
  '/extensions/build/bad': {
    status: 400,
    body: { error: { code: 'bad_request', message: 'values.title: no' } },
  },
  '/nodes/agent-1/cancel': { status: 200, body: { ended: true } },
};

function answer(params: { response: ServerResponse; path: string }) {
  const { response, path } = params;
  const known = ANSWERS[path];

  if (path.startsWith('/attachments/')) {
    response.writeHead(200, { 'content-type': 'image/png', 'content-disposition': 'inline' });
    response.end(Buffer.from(PNG));
  } else if (known) {
    response.writeHead(known.status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(known.body));
  } else {
    response.writeHead(204);
    response.end();
  }
}

/** A backend that answers each route the ports use, the way the real one does. */
function serveRoutes() {
  gateway.current().backend.handle(({ request, response }) => {
    answer({ response, path: (request.url ?? '').replace(CONVERSATION, '') });
  });
}

/** What the gateway's backend got, as `METHOD path` without the conversation. */
const reached = () =>
  gateway
    .current()
    .backend.requests.map(({ method, url }) => `${method} ${url.replace(CONVERSATION, '')}`);

describe('the action port and the attachment loader through the real gateway', () => {
  it('reaches the backend on forwarded routes only, with the session and no token in the page', async () => {
    serveRoutes();

    const { client, sent } = gatewayClientOf({
      fixture: gateway.current(),
      cookie: gateway.cookie(),
    });
    const port = actionPortOf({ client, id: SCRIPTED_ID });
    const body = actionInvocationSchema.parse({ view: 'build', component: 'save' });

    expect(await port.extension({ extension: 'build', action: 'save', body, signal })).toEqual({
      saved: true,
    });
    await expect(
      port.extension({ extension: 'build', action: 'bad', body, signal }),
    ).rejects.toMatchObject({ name: 'RefusedError', status: 400 });
    await port.harness({ call: { name: 'stop' }, signal });
    await port.harness({ call: { name: 'message-node', node: NODE, text: 'hi' }, signal });
    await port.harness({ call: { name: 'cancel-node', node: NODE }, signal });
    await port.harness({
      call: {
        name: 'answer-approval',
        approval: approvalIdSchema.parse('ap-1'),
        response: { decision: 'approve' },
      },
      signal,
    });

    expect(reached()).toEqual([
      'POST /extensions/build/save',
      'POST /extensions/build/bad',
      'POST /stop',
      'POST /nodes/agent-1/messages',
      'POST /nodes/agent-1/cancel',
      'POST /approvals/ap-1',
    ]);

    const used = [
      'callExtensionAction',
      'stopPrompt',
      'messageNode',
      'cancelNode',
      'answerApproval',
      'getAttachment',
      'streamChannels',
      'getTree',
    ] as const;

    expect(used.map((name) => ROUTE_ACCESS[name])).toEqual(used.map(() => 'forward'));
    expect(sent.some((headers) => headers.has('authorization'))).toBe(false);
  });

  it('gives the bytes and the media type the server said, through the forced download headers', async () => {
    serveRoutes();

    const { client } = gatewayClientOf({ fixture: gateway.current(), cookie: gateway.cookie() });
    const file = await attachmentLoaderOf({ client, id: SCRIPTED_ID })({
      attachment: REF,
      signal,
    });

    expect(file.mediaType).toBe('image/png');
    expect([...file.bytes]).toEqual([...PNG]);
  });

  it('forces an attachment and a sandbox on the download, and its body still reads', async () => {
    serveRoutes();

    const { origin } = gateway.current().gateway;
    const answer = await fetch(`${origin}/api${CONVERSATION}/attachments/${REF}`, {
      headers: { cookie: gateway.cookie(), origin, 'sec-fetch-site': 'same-origin' },
    });

    expect(answer.headers.get('content-type')).toBe('image/png');
    expect(answer.headers.get('content-disposition')).toMatch(/^attachment/);
    expect(answer.headers.get('content-security-policy')).toBe("sandbox; default-src 'none'");
    expect(answer.headers.get('content-security-policy')).not.toBe(
      securityHeaders()['content-security-policy'],
    );
    expect(new Uint8Array(await answer.arrayBuffer())).toEqual(PNG);
  });
});
