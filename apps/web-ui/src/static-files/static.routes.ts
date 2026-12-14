import type { ServerResponse } from 'node:http';
import { sendFixed } from '../refusal/refusal.helper.js';
import { securityHeaders } from '../security-headers/security-headers.utils.js';
import type { StaticManifest } from './static-files.types.js';

/**
 * Answers a page request (GET or HEAD, already checked) from the fixed list: the file whose key is
 * exactly `path`, or the fixed 404. `path` is the raw path with no query string; it is only ever
 * a key of the list, never joined to a folder.
 */
export function handlePage(params: {
  response: ServerResponse;
  manifest: StaticManifest;
  path: string;
}): void {
  const { response, manifest, path } = params;
  const file = manifest.get(path);

  if (file === undefined) {
    sendFixed({ response, answer: 'not_found' });

    return;
  }

  response.writeHead(200, {
    ...securityHeaders(),
    'content-type': file.type,
    'content-length': file.body.length,
  });
  // node:http sends no body for a HEAD request, whatever is passed here.
  response.end(file.body);
}
