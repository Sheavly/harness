import { createClient } from '@sheavly/client/client/client.helper';
import type { WebClient } from '../ports/ports.types.js';
import { API_PATH } from './shell.constants.js';
import type { ShellEnvironment } from './shell.types.js';

/**
 * The client of the page: no token and no Authorization header (the gateway adds it), only the
 * session cookie the browser keeps to itself, sent to this origin. Every request the page makes
 * goes through the one `fetch` of its environment.
 */
export function pageClientOf(env: ShellEnvironment): WebClient {
  return createClient({
    url: new URL(API_PATH, env.location.origin).href,
    gateway: true,
    fetch: env.fetch,
  });
}
