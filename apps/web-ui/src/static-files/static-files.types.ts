/** One file of the page, held in memory from start. */
export type StaticFile = {
  /** The Content-Type to answer with. */
  type: string;
  /** The whole file. */
  body: Buffer;
};

/**
 * The fixed list of files the gateway serves, keyed by the exact request path (`/assets/app.js`).
 * It is made once at start and never changes, so nothing a request sends can name a file outside
 * it.
 */
export type StaticManifest = ReadonlyMap<string, StaticFile>;
