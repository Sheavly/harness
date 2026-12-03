import { API_ROUTES } from '@sheavly/protocol/api/api.constants';
import type { RouteName } from '@sheavly/protocol/api/api.types';
import type { DownloadedFile } from '../client/client.types.js';
import {
  FALLBACK_REPLACEMENT,
  FALLBACK_UNSAFE,
  RFC8187_UNRESERVED_GAPS,
} from './fake-file.constants.js';
import type { FakeUpload } from './testing.types.js';

/** Test-only: a media type as the backend reads a Content-Type: lower-cased, parameters dropped. */
const bareMediaType = (contentType: string): string =>
  (contentType.split(';')[0] ?? '').trim().toLowerCase();

/** Test-only: an upload request as a fake handler gets it, the Content-Type normalised. */
export async function uploadOf(request: Request): Promise<FakeUpload> {
  return {
    bytes: new Uint8Array(await request.arrayBuffer()),
    mediaType: bareMediaType(request.headers.get('content-type') ?? ''),
    name: new URL(request.url).searchParams.get('name') ?? undefined,
  };
}

/** Test-only: whether a raw body is over what its route reads, which the backend refuses first. */
export function isOverRawLimit(params: { name: RouteName; body: unknown }): boolean {
  const { name, body } = params;
  const route = API_ROUTES[name];

  return 'rawBody' in route && (body as FakeUpload).bytes.byteLength > route.rawBody.maxBytes;
}

/** Test-only: a name as the backend's `filename*` carries it (RFC 8187). */
const extendedName = (name: string): string =>
  encodeURIComponent(name).replaceAll(
    RFC8187_UNRESERVED_GAPS,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/** Test-only: the backend's `Content-Disposition` for a file name: `filename*` and an ASCII fallback. */
const dispositionOf = (name: string): string =>
  `attachment; filename="${name.replaceAll(FALLBACK_UNSAFE, FALLBACK_REPLACEMENT)}"; filename*=UTF-8''${extendedName(name)}`;

/** Test-only: the answer of a download route, with the headers the backend gives a file. */
export function fileResponse(file: DownloadedFile): Response {
  return new Response(file.bytes as NonNullable<ConstructorParameters<typeof Response>[0]>, {
    headers: {
      'content-type': file.mediaType,
      'content-length': String(file.bytes.byteLength),
      'cross-origin-resource-policy': 'same-origin',
      ...(file.name !== undefined && { 'content-disposition': dispositionOf(file.name) }),
    },
  });
}
