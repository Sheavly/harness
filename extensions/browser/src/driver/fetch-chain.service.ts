import { ORIGIN_ACTING_RESPONSE_HEADERS } from './fetch-rules.constants.js';
import type { FetchContext } from './fetch-rules.types.js';
import { mayRead, originOf, taintedAfter } from './fetch-rules.utils.js';

type Headers = Readonly<Record<string, string>>;

/**
 * What a chain of requests (a request and the redirects followed from it) may do, by the rules of
 * the Fetch standard that the browser would have held it to. One is made for each request the
 * driver or the proxy serves; it remembers whether a redirect has left the document's origin
 * (after which a response is read only for `Origin: null`, and no cookie goes along), and answers
 * what a hop may read, send and keep. Where the route does not show what the rules need (the
 * credentials mode), the strict reading is taken: a request that carried no cookie is one without
 * credentials.
 */
export class FetchChain {
  private tainted = false;
  private sameOriginSoFar = true;
  /** Whether every address so far is of the origin the request began at, which may not be the document's. */
  private atStartOrigin = true;
  private readonly startOrigin: string;
  readonly context: FetchContext;
  /**
   * The request the page made: its method and the headers it carried. A redirect may change both
   * (a body is dropped and the method turns into GET, the headers of the page are left behind on
   * another origin), but the browser asks the server of the new address about what the page
   * asked for, so that is what is asked there.
   */
  readonly start: { method: string; headers: Headers };

  constructor(params: {
    context: FetchContext;
    request: { url: string; method: string; headers: Headers };
  }) {
    this.context = params.context;
    this.startOrigin = originOf(params.request.url);
    this.start = { method: params.request.method, headers: params.request.headers };
  }

  /**
   * What the page is handed as the answer of the chain. A request that is not in CORS mode (an
   * image, a stylesheet, a script) and was redirected out of the document's origin is followed, and
   * the browser would have called what it got opaque, which the driver cannot keep (a redirect
   * handed to the browser is followed without asking the route, measured). So it is sent nothing
   * on the hops after it left and keeps nothing from them. That includes the headers of the answer
   * that act on an origin (`ORIGIN_ACTING_RESPONSE_HEADERS`, the cookies first), which the browser
   * would apply to the address the page asked: they are dropped for any chain that left the
   * origin the request began at, in CORS mode too, and a chain that came back is dropped as well,
   * since another origin answered somewhere on it. A chain that stayed keeps them.
   */
  answer<T extends { setCookies: readonly string[]; headers: Headers }>(response: T): T {
    return this.atStartOrigin
      ? response
      : { ...response, setCookies: [], headers: this.answerHeaders(response.headers) };
  }

  /** The headers of an answer the browser is given, by the same rule as `answer` (the streamed path has no `setCookies`). */
  answerHeaders<V>(headers: Readonly<Record<string, V>>): Record<string, V> {
    return this.atStartOrigin
      ? { ...headers }
      : Object.fromEntries(
          Object.entries(headers).filter(
            ([name]) => !ORIGIN_ACTING_RESPONSE_HEADERS.includes(name.toLowerCase()),
          ),
        );
  }

  /** The request included credentials: the cookies of its first address say so, a redirect does not change it. */
  get credentialed(): boolean {
    return this.context.cookie !== undefined;
  }

  /** The origin the request names for itself now: `null` once a redirect has tainted it. */
  get origin(): string {
    return this.tainted ? 'null' : this.context.documentOrigin;
  }

  /** Whether the address is of another origin than the document's, for a request in CORS mode. */
  isCrossOrigin(url: string): boolean {
    return this.context.cors && originOf(url) !== this.context.documentOrigin;
  }

  /** Whether the page may read what `url` answered: always for its own origin, else when the server allows it. */
  mayRead(params: { url: string; headers: Headers }): boolean {
    return (
      !this.isCrossOrigin(params.url) ||
      mayRead({ headers: params.headers, origin: this.origin, credentialed: this.credentialed })
    );
  }

  /**
   * The cookies a later hop sends: the jar's for the address, only where the browser would send
   * them (the request had cookies and every address so far, this one included, is of the
   * document's origin, where SameSite does not come into it). The first hop is the browser's own.
   */
  async cookiesFor(params: {
    hop: number;
    url: string;
    withCookies: (url: string) => Promise<Headers>;
  }): Promise<Headers> {
    const same = this.sameOriginSoFar && originOf(params.url) === this.context.documentOrigin;

    return params.hop > 0 && this.credentialed && same ? params.withCookies(params.url) : {};
  }

  /**
   * Whether the cookies a redirect response set are kept, since the browser never sees that
   * response: a navigation is a visit and keeps them, anything else on the terms of a send.
   */
  mayKeepCookies(params: { navigation: boolean; url: string }): boolean {
    return (
      params.navigation ||
      (this.credentialed && this.sameOriginSoFar && !this.isCrossOrigin(params.url))
    );
  }

  /** The request a redirect leads to, with the `Origin` it would carry once the chain has left the document. */
  followedBy(params: { from: string; to: string; headers: Headers }): Headers {
    this.tainted = taintedAfter({
      tainted: this.tainted,
      documentOrigin: this.context.documentOrigin,
      from: params.from,
      to: params.to,
    });
    this.sameOriginSoFar =
      this.sameOriginSoFar && originOf(params.to) === this.context.documentOrigin;
    this.atStartOrigin = this.atStartOrigin && originOf(params.to) === this.startOrigin;

    return this.context.cors && !this.sameOriginSoFar
      ? { ...params.headers, origin: this.origin }
      : params.headers;
  }
}
