const FENCE = '```';

/**
 * What a model writes as an answer: headings, bullets nested four levels, numbered steps with
 * sub-steps and a fenced code block, a table and a quote. It is the shape of an ordinary reply,
 * and it must render as components wherever it is put, never be refused for how deep it nests.
 */
export const REPLY = [
  '# Fixing the flaky test',
  '',
  'The failure comes from a race in the test setup. Here is what I found and what I changed.',
  '',
  '## Root cause',
  '',
  '- The fixture starts the server asynchronously',
  '  - it returns before the port is bound',
  '    - on a slow machine the first request is refused',
  '      - which shows up as `ECONNREFUSED` in the log',
  '- The retry helper swallows the error, so the failure moves to the next test',
  '',
  '## Steps',
  '',
  '1. Wait for the server before the first request:',
  '',
  `   ${FENCE}ts`,
  '   await server.ready();',
  `   ${FENCE}`,
  '',
  '2. Remove the retry helper',
  '   1. delete `retry.ts`',
  '   2. update the three imports',
  '      - `api.test.ts`',
  '      - `login.test.ts`',
  '3. Run the suite twice',
  '',
  '## Results',
  '',
  '| Run | Before | After |',
  '| --- | ------ | ----: |',
  '| 1 | fail | pass |',
  '| 2 | pass | pass |',
  '',
  '> Note: the second run was on CI, where the port is bound faster.',
  '',
  'See [the docs](https://example.com/docs) for the `ready()` contract.',
].join('\n');

/** Bullets nested seven levels, a quote holding a list that holds a quote: nesting past anything real. */
export const DEEP_REPLY = [
  '# Notes',
  '',
  '- one',
  '  - two',
  '    - three',
  '      - four',
  '        - five',
  '          - six',
  '            - seven',
  '',
  '> a quote',
  '>',
  '> - with a list',
  '>   - and a deeper one',
  '>     > and a quote in it',
  '>     > - and a list in that',
].join('\n');

const lines = (count: number, line: (index: number) => string) =>
  Array.from({ length: count }, (_, index) => line(index)).join('\n');

/** A long list of rich bullets: bold, a link and code in each (300 of them are 15 KB). */
export const richBullets = (count: number) =>
  lines(
    count,
    (index) =>
      `- **Item ${String(index)}** [docs](https://example.com/d/${String(index)}) \`cmd ${String(index)}\``,
  );

/** Bullets four levels deep, repeated (120 of them are 6.7 KB). */
export const nestedBullets = (count: number) =>
  lines(
    count,
    (index) =>
      `- top ${String(index)}\n  - second\n    - third\n      - fourth of ${String(index)}`,
  );

/** A quote of rich bullets (400 of them). */
export const quotedBullets = (count: number) =>
  lines(
    count,
    (index) =>
      `> - **q${String(index)}** [l](https://e.com/${String(index)}) \`c${String(index)}\``,
  );
