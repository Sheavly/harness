// The terminal's text is `SafeText` (`apps/terminal/src/render/terminal-text.types.ts`): a branded
// string only `plainTerminalText` makes. The type refuses a raw string where a view draws text;
// these blocks hold what it cannot (the rules are in `rules/safe-text-syntax.js`):
//
// - a cast to `SafeText` is written in the producer file only;
// - `trustedSafeText`, which brands without escaping, is named in the producer file and in the one
//   place that writes its own styling around escaped code (`codeRows`);
// - a file of `views/` draws in Ink's `<Text>` only if it is on the short list below, each of which
//   draws text this module escaped (a link, the runs of a text, a painted row, the frame's header,
//   the divider's rule) or is the primitive that takes `SafeText`; every other view goes through
//   `ViewText`, `ViewRow` or `ViewPaintedRow`;
// - no file of `views/` reads input (`useInput`, `useFocus`, `useFocusManager`, `usePaste`,
//   `useStdin`, `useApp`) or takes Ink whole: the catalogue is inert until terminal interaction exists;
// - no file of `views/` writes to `process.stdout`, `process.stderr` or `console`: a view is drawn;
// - the source of `views/` imports only `Box` and `Text` from Ink, only `visibleWidth` from the
//   terminal's UI library, and creates no `ink-*` host element by its tag.
//
// The terminal app spreads `safeTextConfinement` into its config; its files are relative to that
// app. Tests and fakes are exempt from the `<Text>` rule and from the import lists (a test draws a
// `<Text>` and renders with `renderToString` to check the frame); a cast, `trustedSafeText`, input
// and output are refused there too, so a test cannot brand text, read the keyboard or print either.

const SOURCE_FILES = ['src/**/*.{ts,tsx}'];
const VIEW_FILES = ['src/views/**/*.{ts,tsx}'];

/** The one file that makes `SafeText`: the cast and `trustedSafeText` are written here. */
const SAFE_TEXT_PRODUCER = 'src/render/terminal-text.utils.ts';
/** The one other file that calls `trustedSafeText`: it styles escaped code. */
const TRUSTED_SAFE_TEXT_CALLERS = ['src/views/code-rows.utils.ts'];
/**
 * The files of `views/` that import Ink's `Text`: the primitive that takes `SafeText`, and the
 * files that draw a `<Text>` of text the module already escaped (a link's label, a text's runs, a
 * painted row, the frame's header, the divider's rule).
 */
const VIEW_TEXT_FILES = [
  'src/views/view-text.component.tsx',
  'src/views/view-link.component.tsx',
  'src/views/view-runs.component.tsx',
  'src/views/view-painted.component.tsx',
  'src/views/view-frame.component.tsx',
  'src/views/divider.component.tsx',
];
/** Tests and fakes of the views, which draw a `<Text>` to check the frame and the primitives. */
const VIEW_TEST_FILES = [
  'src/views/**/__tests__/**',
  'src/views/**/*.test.{ts,tsx}',
  'src/views/**/*.fake.{ts,tsx}',
];

export const safeTextConfinement = [
  {
    files: SOURCE_FILES,
    rules: { 'harness/no-safe-text-cast': 'error', 'harness/no-trusted-safe-text': 'error' },
  },
  {
    files: TRUSTED_SAFE_TEXT_CALLERS,
    rules: { 'harness/no-trusted-safe-text': 'off' },
  },
  {
    files: [SAFE_TEXT_PRODUCER],
    rules: { 'harness/no-safe-text-cast': 'off', 'harness/no-trusted-safe-text': 'off' },
  },
  {
    files: VIEW_FILES,
    rules: {
      'harness/no-view-ink-text': 'error',
      'harness/no-view-ink-input': 'error',
      'harness/no-view-output': 'error',
      'harness/no-view-imports': 'error',
    },
  },
  {
    files: [...VIEW_TEXT_FILES, ...VIEW_TEST_FILES],
    rules: { 'harness/no-view-ink-text': 'off' },
  },
  {
    files: VIEW_TEST_FILES,
    rules: { 'harness/no-view-imports': 'off' },
  },
];
