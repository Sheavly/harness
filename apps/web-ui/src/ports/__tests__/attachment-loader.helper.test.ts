import { describe, expect, it } from 'vitest';
import { clientOn, fakeServer } from '@sheavly/client/testing/fake-server.fake';
import type { FakeHandlers } from '@sheavly/client/testing/testing.types';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { hangingClient } from '../../testing/hanging-client.fake.js';
import { bytesOfKind, svgBytes } from '../../testing/image-bytes.fake.js';
import { SCRIPTED_ID } from '../../testing/scripted-channels.fake.js';
import { attachmentLoaderOf } from '../attachment-loader.helper.js';

const REF = attachmentRefSchema.parse('7d3f1c52-4a0e-4f64-9c1b-2f6a8e0b5d31');

/** A loader over a fake server that answers `handlers`, and the calls the server got. */
function loaderOn(handlers: FakeHandlers) {
  const server = fakeServer(handlers);

  return { load: attachmentLoaderOf({ client: clientOn(server), id: SCRIPTED_ID }), server };
}

describe('attachmentLoaderOf', () => {
  it('downloads the attachment of the conversation and gives its bytes and the type said', async () => {
    const bytes = bytesOfKind({ kind: 'png', length: 32 });
    const { load, server } = loaderOn({
      getAttachment: () => ({ bytes, mediaType: 'image/png', name: 'shot.png' }),
    });
    const file = await load({ attachment: REF, signal: new AbortController().signal });

    expect(file).toEqual({ bytes, mediaType: 'image/png' });
    expect(server.calls.map(({ name, call }) => [name, call.params])).toEqual([
      ['getAttachment', { id: SCRIPTED_ID, attachment: REF }],
    ]);
  });

  it('checks nothing: a type and bytes the page will refuse are handed over as they came', async () => {
    const bytes = svgBytes();
    const { load } = loaderOn({
      getAttachment: () => ({ bytes, mediaType: 'image/svg+xml', name: undefined }),
    });

    expect(await load({ attachment: REF, signal: new AbortController().signal })).toEqual({
      bytes,
      mediaType: 'image/svg+xml',
    });
  });

  it('rejects with the client’s refusal when the server has no such file', async () => {
    const { load } = loaderOn({
      getAttachment: () => ({ refuse: { status: 404, code: 'not_found' } }),
    });

    await expect(
      load({ attachment: REF, signal: new AbortController().signal }),
    ).rejects.toMatchObject({ name: 'RefusedError', status: 404, code: 'not_found' });
  });

  it('stops the download when the image goes away: the signal reaches the request', async () => {
    const { client, expectLetGoOnAbort } = hangingClient();
    const load = attachmentLoaderOf({ client, id: SCRIPTED_ID });

    await expectLetGoOnAbort((signal) => load({ attachment: REF, signal }));
  });

  it('refuses a reference that is no UUID before any request', async () => {
    const { load, server } = loaderOn({
      getAttachment: () => ({ bytes: new Uint8Array(), mediaType: 'image/png', name: undefined }),
    });
    // A view can name only a reference, but the loader holds the line itself: the client refuses it.
    const hostile = Object.assign(
      { attachment: REF, signal: new AbortController().signal },
      { attachment: '../../tree' },
    );

    await expect(load(hostile)).rejects.toThrow();
    expect(server.calls).toEqual([]);
  });
});
