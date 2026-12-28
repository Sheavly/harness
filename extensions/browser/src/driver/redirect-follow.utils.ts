import { REDIRECT_STATUSES } from './driver.constants.js';
import type { HopRequest, HopResponse } from './request-flow.types.js';

/** What of a response decides whether it sends the request somewhere else. */
type Redirecting = Pick<HopResponse, 'status' | 'location'>;

/** Whether the response sends the request somewhere else. */
export function isRedirect(response: Pick<HopResponse, 'status'>): boolean {
  return REDIRECT_STATUSES.includes(response.status);
}

/** Where a redirect points, resolved against the address that sent it, or null when it points nowhere. */
export function redirectTarget(params: { response: Redirecting; from: string }): string | null {
  const { response, from } = params;

  if (!response.location || !URL.canParse(response.location, from)) {
    return null;
  }

  return new URL(response.location, from).href;
}

/**
 * The request a redirect leads to, as a browser would send it: 301, 302 and 303 turn a request
 * with a body into a GET; 307 and 308 keep the method and body, which is refused here (null)
 * unless the body is empty, so no form is sent twice to somewhere the user never saw.
 */
export function followingRequest(params: {
  request: HopRequest;
  response: Redirecting;
  target: string;
}): HopRequest | null {
  const { request, response, target } = params;
  const plain = ['GET', 'HEAD'].includes(request.method);

  if (plain) {
    return { ...request, url: target };
  }

  if (response.status === 307 || response.status === 308) {
    return null;
  }

  return { ...request, url: target, method: 'GET', body: null };
}
