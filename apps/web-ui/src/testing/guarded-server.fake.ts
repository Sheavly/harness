import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { sendFixed } from '../refusal/refusal.helper.js';
import type { CheckedRequest } from '../request-checks/request-checks.types.js';
import { checkRequest } from '../request-checks/request-checks.utils.js';

/**
 * A real listener on 127.0.0.1 that runs the request checks first and refuses what fails them
 * with the fixed 403; what passes goes to `onAllowed`. It stands for the front of the gateway in
 * a test of one stage behind it. Tests only.
 */
export async function startGuardedServer(params: {
  onAllowed: (allowed: {
    request: IncomingMessage;
    response: ServerResponse;
    checked: CheckedRequest;
  }) => void;
}): Promise<{ port: number; close: () => Promise<void> }> {
  const server = createServer((request, response) => {
    const check = checkRequest({
      method: request.method ?? '',
      url: request.url ?? '',
      rawHeaders: request.rawHeaders,
      port: (server.address() as AddressInfo).port,
    });

    if (check.allowed) params.onAllowed({ request, response, checked: check.request });
    else sendFixed({ response, answer: 'forbidden' });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    port: (server.address() as AddressInfo).port,
    close: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
