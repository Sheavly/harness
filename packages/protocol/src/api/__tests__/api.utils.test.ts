import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MAX_ATTACHMENT_BYTES } from '../../attachment/attachment.constants.js';
import { serverErrorCodeSchema } from '../../server/server.validator.js';
import { API_ROUTES, OPENAPI_FILE, ROUTE_TABLE_DOC } from '../api.constants.js';
import type { ApiRoute } from '../api.types.js';
import { openApiDocument, withRouteTable } from '../api.utils.js';
import { refsIn } from '../../testing/refs.fake.js';

const PACKAGE_ROOT = join(import.meta.dirname, '../../..');

describe('the route table in docs/contract.md', () => {
  it('is generated from API_ROUTES (rerun `npm run schema -w @sheavly/protocol`)', async () => {
    const markdown = await readFile(join(PACKAGE_ROOT, ROUTE_TABLE_DOC), 'utf8');
    const generated = withRouteTable(markdown);

    expect(generated).not.toBeNull();
    // Prettier pads the written table, so compare cells, not spacing.
    const cells = (text: string | null) =>
      (text ?? '').replaceAll(/[ \t]+/g, ' ').replaceAll(/-{3,}/g, '---');

    expect(cells(markdown)).toEqual(cells(generated));
  });
});

describe('openApiDocument', () => {
  it('matches the committed openapi.json (rerun `npm run schema -w @sheavly/protocol`)', async () => {
    const committed: unknown = JSON.parse(await readFile(join(PACKAGE_ROOT, OPENAPI_FILE), 'utf8'));

    expect(committed).toEqual(openApiDocument());
  });

  it('has one operation per route, named after it, under its path and method', () => {
    const { paths } = openApiDocument();

    for (const [operationId, route] of Object.entries(API_ROUTES)) {
      expect(paths[route.path]?.[route.method]).toMatchObject({ operationId });
    }
  });

  it('names each route after what it does: get/query/list for a read, a verb for a change', () => {
    for (const [operationId, route] of Object.entries(API_ROUTES)) {
      const reads = /^(get|query|list|stream)[A-Z]/.test(operationId);

      expect({ operationId, reads }).toEqual({ operationId, reads: route.effect === 'read' });
    }
  });

  it('gives each path at most one route per method, and every path param a name', () => {
    const seen = new Set<string>();

    for (const route of Object.values(API_ROUTES)) {
      const key = `${route.method} ${route.path}`;

      expect(seen.has(key)).toBe(false);
      seen.add(key);
      expect(route.path).toMatch(
        /^\/(conversations|stored-conversations|setup|adapters|profiles|default-profile|workspace-profiles|trusted-workspaces|permissions|terminal-settings|health|handshake)(\/(\{[a-z]+\}|[a-z-]+))*$/,
      );
    }
  });

  it('has no route that follows the whole conversation as one stream of entries', () => {
    expect(Object.keys(API_ROUTES)).not.toContain('streamConversation');
    expect(Object.keys(openApiDocument().paths)).not.toContain('/conversations/{id}/stream');
  });

  it('describes the channel stream as server-sent events of subscribe frames, from a subscribe request', () => {
    const { paths } = openApiDocument();

    expect(paths['/conversations/{id}/subscribe']?.query).toMatchObject({
      operationId: 'streamChannels',
      requestBody: {
        content: {
          'application/json': { schema: { $ref: '#/components/schemas/SubscribeRequest' } },
        },
      },
      responses: {
        200: {
          content: {
            'text/event-stream': { itemSchema: { $ref: '#/components/schemas/SubscribeFrame' } },
          },
        },
      },
    });
  });

  it('names the conversation’s tree, usage and views channels in the channel stream’s summary, which the document carries', () => {
    const operation = openApiDocument().paths['/conversations/{id}/subscribe']?.query;

    for (const channel of ['tree', 'usage', 'views']) {
      expect(API_ROUTES.streamChannels.summary).toContain(`its ${channel}`);
    }

    expect(operation).toMatchObject({ summary: API_ROUTES.streamChannels.summary });
  });

  it('lists the views channel’s entries and snapshot among the subscribe frames, under the channel name `views`', () => {
    const { schemas } = openApiDocument().components;
    const frame = JSON.stringify(schemas.SubscribeFrame);
    const entry = JSON.stringify(schemas.ViewsChannelEntry);
    const snapshot = JSON.stringify(schemas.ViewsSnapshot);

    expect(frame).toContain('#/components/schemas/ViewsChannelEntry');
    expect(frame).toContain('#/components/schemas/ViewsSnapshot');
    expect(snapshot).toContain('"channel":{"type":"string","const":"views"}');
    expect(entry).toContain('"channel":{"type":"string","const":"views"}');

    for (const type of ['opened', 'view_put', 'view_patch', 'view_removed']) {
      expect(entry).toContain(`"type":{"type":"string","const":"${type}"}`);
    }
  });

  it('takes the views channel by the subscribe route, whose body and frames are the generic ones', () => {
    expect(
      API_ROUTES.streamChannels.body.safeParse({
        subscriptions: [{ channel: 'views', from: 'snapshot' }],
      }).success,
    ).toBe(true);
    expect(
      API_ROUTES.streamChannels.response.stream.safeParse({
        channel: 'views',
        cursor: 's0',
        at: 1,
        type: 'snapshot',
        views: [],
      }).success,
    ).toBe(true);
  });

  it('offers no header parameter on any operation: the channel stream’s frames have no id, a client resumes by its request body', () => {
    const operationSchema = z.object({
      parameters: z.array(z.object({ in: z.string() })).default([]),
    });
    const operations = Object.values(openApiDocument().paths).flatMap((item) =>
      Object.values(item).map((operation) => operationSchema.parse(operation)),
    );
    const headerParameters = operations.flatMap((operation) =>
      operation.parameters.filter((parameter) => parameter.in === 'header'),
    );

    expect(operations.length).toBeGreaterThan(0);
    expect(headerParameters).toEqual([]);
  });

  it('answers a sent prompt with JSON at once, never with a stream that waits for its run', () => {
    const { paths } = openApiDocument();

    expect(paths['/conversations/{id}/prompts']?.post).toMatchObject({
      responses: {
        200: {
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/PromptSent' } },
          },
        },
      },
    });
  });

  it('addresses a command to a node in the path, with the node in no body: cancel has none, a message holds only its text', () => {
    expect(API_ROUTES.cancelNode).toMatchObject({
      effect: 'change',
      method: 'post',
      path: '/conversations/{id}/nodes/{node}/cancel',
      response: { status: 200 },
    });
    expect(API_ROUTES.cancelNode.response.schema.parse({ ended: false })).toEqual({ ended: false });
    expect('body' in API_ROUTES.cancelNode).toBe(false);
    expect(API_ROUTES.messageNode).toMatchObject({
      effect: 'change',
      method: 'post',
      path: '/conversations/{id}/nodes/{node}/messages',
      response: { status: 204 },
    });
    expect(API_ROUTES.messageNode.body.safeParse({ text: 'go', node: 'agent-2' }).data).toEqual({
      text: 'go',
    });
  });

  it('has no route that delivers text to a running prompt', () => {
    expect(Object.keys(API_ROUTES)).not.toContain('sendFollowup');
    expect(Object.keys(openApiDocument().paths)).not.toContain('/conversations/{id}/followups');
  });

  it('yields a prompt with no body and a JSON acceptance response', () => {
    expect(API_ROUTES.yieldPrompt).toMatchObject({
      effect: 'change',
      method: 'post',
      path: '/conversations/{id}/yield',
      response: { status: 200 },
    });
    expect('body' in API_ROUTES.yieldPrompt).toBe(false);
    expect(openApiDocument().paths['/conversations/{id}/yield']?.post).toMatchObject({
      operationId: 'yieldPrompt',
    });
  });

  it('takes an uploaded file as the raw body, with its name in the query and a bound, and answers its record', () => {
    const operation = openApiDocument().paths['/conversations/{id}/attachments']?.post;

    expect(API_ROUTES.uploadAttachment).toMatchObject({
      effect: 'change',
      method: 'post',
      rawBody: { maxBytes: MAX_ATTACHMENT_BYTES },
      response: { status: 201 },
    });
    expect('body' in API_ROUTES.uploadAttachment).toBe(false);
    expect(operation).toMatchObject({
      operationId: 'uploadAttachment',
      requestBody: { content: { '*/*': { schema: { type: 'string', format: 'binary' } } } },
      parameters: expect.arrayContaining([
        expect.objectContaining({ name: 'name', in: 'query', required: false }),
      ]) as unknown,
      responses: {
        201: {
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/StoredAttachment' } },
          },
        },
      },
    });
  });

  it('answers a download as bytes with the headers that keep them from being rendered', () => {
    const operation = openApiDocument().paths['/conversations/{id}/attachments/{attachment}']?.get;

    expect(API_ROUTES.getAttachment.response).toEqual({ status: 200, bytes: true });
    expect(operation).toMatchObject({
      operationId: 'getAttachment',
      responses: {
        200: {
          headers: {
            'Content-Disposition': expect.anything() as unknown,
            'X-Content-Type-Options': { schema: { const: 'nosniff' } },
            'Content-Security-Policy': expect.anything() as unknown,
            'Cache-Control': { schema: { const: 'private, no-store' } },
          },
          content: { '*/*': { schema: { type: 'string', format: 'binary' } } },
        },
      },
    });
  });

  it('answers the live route as binary frames, never as server-sent events, behind the bearer token', () => {
    const operation = openApiDocument().paths['/conversations/{id}/live']?.query;

    expect(API_ROUTES.streamLiveFrames).toMatchObject({ effect: 'read', method: 'query' });
    expect('public' in API_ROUTES.streamLiveFrames).toBe(false);
    expect(operation).toMatchObject({
      operationId: 'streamLiveFrames',
      requestBody: {
        content: { 'application/json': { schema: { $ref: '#/components/schemas/LiveRequest' } } },
      },
      responses: {
        200: {
          headers: { 'X-Content-Type-Options': { schema: { const: 'nosniff' } } },
          content: { 'application/octet-stream': { schema: { format: 'binary' } } },
        },
      },
    });
    expect(JSON.stringify(operation)).not.toContain('text/event-stream');
  });

  it('never gives a route both a JSON body and a raw one, and bounds every raw one by the attachment limit', () => {
    for (const route of Object.values<ApiRoute>(API_ROUTES)) {
      if (!route.rawBody) continue;

      expect(route.body).toBeUndefined();
      expect(route.rawBody.maxBytes).toBeGreaterThan(0);
      expect(route.rawBody.maxBytes).toBeLessThanOrEqual(MAX_ATTACHMENT_BYTES);
    }
  });

  it('has an error code for each way a file is refused, apart from a failing store', () => {
    expect(serverErrorCodeSchema.options).toEqual(
      expect.arrayContaining([
        'payload_too_large',
        'unsupported_type',
        'invalid_attachment',
        'quota_exceeded',
        'request_timeout',
        'busy',
        'storage_failed',
      ]),
    );
  });

  it('marks exactly health and the handshake public, and nothing else', () => {
    const marked = Object.entries(API_ROUTES)
      .filter(([, route]) => 'public' in route)
      .map(([name]) => name);

    expect(marked).toEqual(['getHealth', 'queryHandshake']);
  });

  it('lifts the bearer requirement from public operations only', () => {
    const { paths, security } = openApiDocument();

    expect(security).toEqual([{ bearer: [] }]);

    for (const [operationId, route] of Object.entries(API_ROUTES)) {
      const operation = paths[route.path]?.[route.method];

      expect({ operationId, security: (operation as { security?: unknown }).security }).toEqual({
        operationId,
        security: 'public' in route ? [] : undefined,
      });
    }
  });

  it('gives a public route no path parameter', () => {
    for (const route of Object.values(API_ROUTES)) {
      if ('public' in route) expect(route.path).not.toContain('{');
    }
  });

  it('only references schemas it defines', () => {
    const document = openApiDocument();
    const names = refsIn(document).map((ref) => ref.replace('#/components/schemas/', ''));

    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((name) => !(name in document.components.schemas))).toEqual([]);
  });
});
