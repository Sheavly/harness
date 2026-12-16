/** The page the gateway serves at `/` and at its own path. */
export const INDEX_FILE_NAME = 'index.html';

/** The path of the page. */
export const INDEX_PATH = '/';

/** The most files a page may have; more means the folder is not a built page. */
export const MAX_STATIC_FILES = 512;

/** How many folders deep the page may go; deeper is not looked at. */
export const MAX_STATIC_DEPTH = 8;

/** The largest file the gateway holds; a bigger one means the folder is not a built page. */
export const MAX_STATIC_FILE_BYTES = 8 * 1024 * 1024;

/**
 * What a file or folder name may be to be served: letters, digits, dot, dash, underscore, and not
 * starting with a dot. A name outside it is not in the list, so the path a browser sends is exactly
 * a key of the manifest or nothing.
 */
export const SERVABLE_NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;

/** The type of each file extension the gateway serves; any other extension is not served. */
export const CONTENT_TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  map: 'application/json; charset=utf-8',
  json: 'application/json; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  ico: 'image/x-icon',
  woff2: 'font/woff2',
  txt: 'text/plain; charset=utf-8',
};

/** The message when the page cannot be served; it names no path. */
export const CLIENT_NOT_BUILT_MESSAGE =
  'The web UI page is not built: run `npm run build -w @sheavly/web-ui` first.';
