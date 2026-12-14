import { BackendTarget } from '../proxy/backend-target.service.js';
import { forwardRequest } from '../proxy/proxy.helper.js';
import type { ProxyLimits } from '../proxy/proxy.types.js';
import { sendFixed } from '../refusal/refusal.helper.js';
import { matchRoute } from '../route-access/route-access.utils.js';
import { startGuardedServer } from './guarded-server.fake.js';

/**
 * The gateway as far as the proxy: the request checks, the route allow-list, then the forward to
 * a backend on 127.0.0.1, with no session in between. A path outside the API, or an API path the
 * allow-list does not match, gets the fixed 404. Tests only.
 */
export async function startProxyGateway(params: {
  backendPort: number;
  token: string;
  limits?: ProxyLimits;
}) {
  const target = new BackendTarget({
    url: `http://127.0.0.1:${params.backendPort}`,
    token: params.token,
  });

  return startGuardedServer({
    onAllowed: ({ request, response, checked }) => {
      const matched = matchRoute({
        method: request.method ?? '',
        path: checked.path,
        query: checked.query,
      });

      if (matched === undefined) {
        sendFixed({ response, answer: 'not_found' });

        return;
      }

      forwardRequest({
        request,
        response,
        target,
        matched,
        ...(params.limits !== undefined && { limits: params.limits }),
      });
    },
  });
}
