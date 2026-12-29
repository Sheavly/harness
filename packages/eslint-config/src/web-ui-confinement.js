// The web UI's page runs in the user's browser, where a string that becomes markup or code is an
// injection and a store is a place a secret can be left. Its source therefore:
//
// - puts no string into the page as HTML (`harness/no-web-html-injection`: `innerHTML`,
//   `outerHTML`, `insertAdjacentHTML`, `setHTMLUnsafe`, `parseHTMLUnsafe`,
//   `createContextualFragment`, `srcdoc`, `dangerouslySetInnerHTML`, `document.write`);
// - runs no code from a string (`harness/no-web-dynamic-code`: `eval`, `new Function`, a string
//   given to `setTimeout` or `setInterval`, a `script` element made by `createElement`);
// - uses no web storage (`harness/no-web-storage`: `localStorage`, `sessionStorage`, a write to
//   `document.cookie`);
// - imports no test helper (`harness/no-web-testing-import`: a `testing/` folder or a `.fake`
//   module), so what a test or a fake is allowed to do cannot reach production by an import;
// - listens for no key on the whole page (`harness/no-web-document-keys`: `document` or `window`
//   with `keydown`, `keyup` or `keypress`), except in the one file that captures the keyboard for
//   a live view (`DOCUMENT_KEYS_FILE`), so no other code can hear what a user types into one.
//
// Each is a rule of its own (`rules/web-html-syntax.js` says why), set for the whole of the app's
// `src/`, the gateway included: the gateway has no use for a DOM sink either, and one rule for the
// whole source is one fewer exception to keep right. Only tests and fakes are exempt, by what they
// are called (`__tests__/`, `*.test.*`, `*.fake.*`), never by where they are: a jsdom test reads
// `container.innerHTML` to see what was drawn, but a helper in a `testing/` folder that is not a
// fake is source, since production can import it. The web UI app spreads `webUiConfinement` into
// its config; its files are relative to that app.

const SOURCE_FILES = ['src/**/*.{ts,tsx,js,mjs}'];
// A name with more dotted segments after `.test` or `.fake` (`y.fake.helper.ts`) is not exempt.
const TEST_FILES = ['src/**/__tests__/**', 'src/**/*.test.{ts,tsx}', 'src/**/*.fake.{ts,tsx}'];

/**
 * The one file that listens for keys on the whole page: the media component's key capture, which
 * is active only while the user has captured a live view and stops each key before the page sees
 * it. A file of that name anywhere else in `src/` is no exception.
 */
export const DOCUMENT_KEYS_FILE = 'src/catalogue/captured-keys.helper.ts';

export const webUiConfinement = [
  {
    files: SOURCE_FILES,
    ignores: TEST_FILES,
    rules: {
      'harness/no-web-html-injection': 'error',
      'harness/no-web-dynamic-code': 'error',
      'harness/no-web-storage': 'error',
      'harness/no-web-testing-import': 'error',
      'harness/no-web-document-keys': 'error',
    },
  },
  {
    files: [DOCUMENT_KEYS_FILE],
    rules: { 'harness/no-web-document-keys': 'off' },
  },
];
