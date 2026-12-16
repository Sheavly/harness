import { inspect } from 'node:util';
import { BackendTargetError } from '../errors/gateway.errors.js';
import {
  BACKEND_NOT_LOCAL_MESSAGE,
  BACKEND_PROTOCOL,
  BACKEND_TARGET_DESCRIPTION,
  DEFAULT_BACKEND_PORT,
  LOOPBACK_HOST_NAMES,
} from './backend-target.constants.js';
import { TokenScanner } from './token-scanner.service.js';

/** The URL when it is an `http` URL on this machine with no credentials; otherwise undefined. */
function localUrlOf(url: string): URL | undefined {
  if (!URL.canParse(url)) return undefined;

  const parsed = new URL(url);
  const local =
    parsed.protocol === BACKEND_PROTOCOL &&
    LOOPBACK_HOST_NAMES.includes(parsed.hostname) &&
    parsed.username === '' &&
    parsed.password === '';

  return local ? parsed : undefined;
}

/**
 * Where the backend is and the token that opens it. The token is held in a private field and
 * leaves it in one place only, `withAuthorization`, which puts it in the header of one outgoing
 * request. Printing, serialising or inspecting the target shows neither the token nor the URL, so
 * a stray log line or error cannot carry it.
 */
export class BackendTarget {
  readonly #token: string;
  readonly #host: string;
  readonly #port: number;
  readonly #hostHeader: string;

  /**
   * @throws BackendTargetError when the URL is not an `http` URL on this machine without
   * credentials, or the token is empty. The error names no value.
   */
  constructor(params: { url: string; token: string }) {
    const { url, token } = params;
    const parsed = localUrlOf(url);

    if (parsed === undefined || token === '') {
      throw new BackendTargetError(BACKEND_NOT_LOCAL_MESSAGE);
    }

    this.#token = token;
    this.#host = parsed.hostname.replace(/^\[(.*)\]$/, '$1');
    this.#port = parsed.port === '' ? DEFAULT_BACKEND_PORT : Number(parsed.port);
    this.#hostHeader = parsed.host;
  }

  /** The host name to connect to, without the brackets of an IPv6 address. */
  get host(): string {
    return this.#host;
  }

  get port(): number {
    return this.#port;
  }

  /** The Host header the backend gets: its own, never the browser's. */
  get hostHeader(): string {
    return this.#hostHeader;
  }

  /** The headers with the backend's bearer token added: the one place the token is read. */
  withAuthorization(params: { headers: Record<string, string> }): Record<string, string> {
    return { ...params.headers, authorization: `Bearer ${this.#token}` };
  }

  /** A fresh scanner for the body of one backend answer, holding its own copy of the token. */
  scanResponseBody(): TokenScanner {
    return new TokenScanner({ token: Buffer.from(this.#token) });
  }

  /** Whether `text` holds the token verbatim: for a header value of the backend's answer. */
  appearsIn(text: string): boolean {
    return text.includes(this.#token);
  }

  toJSON(): string {
    return BACKEND_TARGET_DESCRIPTION;
  }

  toString(): string {
    return BACKEND_TARGET_DESCRIPTION;
  }

  [inspect.custom](): string {
    return BACKEND_TARGET_DESCRIPTION;
  }
}
