import { beforeAll, describe, expect, it } from 'vitest';
import { lintApp } from '../testing/app-lint.fake.js';
import { ruleIsErrorOn } from '../testing/coding-rule.fake.js';

const terminal = lintApp({ app: 'terminal' });

// The program the lints run on is built once, here, so no test's limit pays for it.
beforeAll(() => terminal.warm('src/views/list.component.tsx'), 180_000);

const CAST = 'harness/no-safe-text-cast';
const TRUSTED = 'harness/no-trusted-safe-text';
const TEXT = 'harness/no-view-ink-text';
const INPUT = 'harness/no-view-ink-input';
const OUTPUT = 'harness/no-view-output';
const IMPORTS = 'harness/no-view-imports';

const PRODUCER = 'src/render/terminal-text.utils.ts';
const TRUSTED_CALLER = 'src/views/code-rows.utils.ts';
/** The files of `views/` that draw an Ink `<Text>`: the explicit list, each justified in the block. */
const TEXT_FILES = [
  'src/views/view-text.component.tsx',
  'src/views/view-link.component.tsx',
  'src/views/view-runs.component.tsx',
  'src/views/view-painted.component.tsx',
  'src/views/view-frame.component.tsx',
  'src/views/divider.component.tsx',
];
/** Views that do not draw text themselves: they go through the primitives. */
const OTHER_VIEWS = [
  'src/views/list.component.tsx',
  'src/views/table.component.tsx',
  'src/views/kv.component.tsx',
  'src/views/view-row.component.tsx',
];
const VIEW_TESTS = [
  'src/views/__tests__/view-frame.component.test.tsx',
  'src/views/testing/ink-mount.fake.ts',
];
/** Terminal code outside `views/`, in the folders that set their own restrictions too. */
const OUTSIDE_VIEWS = [
  'src/react-screen/react-screen.component.tsx',
  'src/chat/chat-session.service.ts',
  'src/render/render.service.ts',
  'src/replay/replay.helper.ts',
  'src/client/conversation.service.ts',
  'src/workbook/run.helper.ts',
];

const CAST_CODE = "export const text = 'x' as SafeText;\n";
const TRUSTED_CODE =
  "import { trustedSafeText } from '../render/terminal-text.utils.js';\nvoid trustedSafeText;\n";
const TEXT_CODE = "import { Text } from 'ink';\nvoid Text;\n";
const INPUT_HOOKS = ['useInput', 'useFocus', 'useFocusManager', 'usePaste', 'useStdin', 'useApp'];

/** The reports of `rule` for `code` written as `file`. */
const reports = terminal.reports;
const count = async (params) => (await reports(params)).length;

describe('a cast to SafeText', () => {
  it('is refused in every file of the terminal but the producer, and says where to make one', async () => {
    for (const file of [...OTHER_VIEWS, TRUSTED_CALLER, ...OUTSIDE_VIEWS, ...VIEW_TESTS]) {
      const messages = await reports({ code: CAST_CODE, file, rule: CAST });

      expect(messages, file).toHaveLength(1);
      expect(messages[0].message, file).toContain('plainTerminalText');
    }
  });

  it('is allowed in the producer file only', async () => {
    expect(await count({ code: CAST_CODE, file: PRODUCER, rule: CAST })).toBe(0);
  });

  it('cannot hide behind an import of the type under another name, outside the producer', async () => {
    const code =
      "import type { SafeText as S } from '../render/terminal-text.types.js';\nvoid (0 as S);\n";

    for (const file of [...OTHER_VIEWS, ...OUTSIDE_VIEWS, ...VIEW_TESTS]) {
      expect(await count({ code, file, rule: CAST }), file).toBe(1);
    }

    expect(await count({ code, file: PRODUCER, rule: CAST })).toBe(0);
  });

  it('is refused as an assertion, through unknown and as an array, outside the producer', async () => {
    const file = 'src/render/render.service.ts';

    for (const code of [
      'export const a = <SafeText>raw;\n',
      'export const b = raw as unknown as SafeText;\n',
      'export const c = raw as SafeText[];\n',
    ]) {
      expect(await count({ code, file, rule: CAST }), code).toBe(1);
    }
  });
});

describe('trustedSafeText', () => {
  it('is refused in every file of the terminal but the producer and the code rows', async () => {
    for (const file of [...OTHER_VIEWS, ...OUTSIDE_VIEWS, ...VIEW_TESTS]) {
      const messages = await reports({ code: TRUSTED_CODE, file, rule: TRUSTED });

      expect(messages.length, file).toBeGreaterThan(0);
      expect(messages[0].message, file).toContain('plainTerminalText');
    }
  });

  it('is allowed in the producer file and in the one file that styles escaped code', async () => {
    for (const file of [PRODUCER, TRUSTED_CALLER]) {
      expect(await count({ code: TRUSTED_CODE, file, rule: TRUSTED }), file).toBe(0);
    }
  });

  it('is refused under an alias and through a namespace import', async () => {
    const file = 'src/views/list.component.tsx';

    for (const code of [
      "import { trustedSafeText as trust } from '../render/terminal-text.utils.js';\nvoid trust;\n",
      "import * as text from '../render/terminal-text.utils.js';\nvoid text.trustedSafeText;\n",
    ]) {
      expect(await count({ code, file, rule: TRUSTED }), code).toBeGreaterThan(0);
    }
  });
});

describe("Ink's Text in the views", () => {
  it('is refused in a view that is not on the list, and says to use the primitives', async () => {
    for (const file of OTHER_VIEWS) {
      const messages = await reports({ code: TEXT_CODE, file, rule: TEXT });

      expect(messages, file).toHaveLength(1);
      expect(messages[0].message, file).toContain('ViewText');
    }
  });

  it('is allowed in the files on the list', async () => {
    for (const file of TEXT_FILES) {
      expect(await count({ code: TEXT_CODE, file, rule: TEXT }), file).toBe(0);
    }
  });

  it('is allowed in the tests and fakes of the views', async () => {
    for (const file of VIEW_TESTS) {
      expect(await count({ code: TEXT_CODE, file, rule: TEXT }), file).toBe(0);
    }
  });

  it('is refused under an alias, through a re-export and through a namespace import', async () => {
    const file = 'src/views/list.component.tsx';

    expect(
      await count({ code: "import { Text as T } from 'ink';\nvoid T;\n", file, rule: TEXT }),
    ).toBe(1);
    expect(await count({ code: "export { Text } from 'ink';\n", file, rule: TEXT })).toBe(1);
    expect(
      await count({ code: "import * as ink from 'ink';\nvoid ink.Text;\n", file, rule: INPUT }),
    ).toBe(1);
  });

  it('is not held outside the views', async () => {
    for (const file of OUTSIDE_VIEWS) {
      expect(await count({ code: TEXT_CODE, file, rule: TEXT }), file).toBe(0);
    }
  });

  it('keeps the allow list to the files that draw text of their own', async () => {
    const on = [];

    for (const file of [...TEXT_FILES, ...OTHER_VIEWS]) {
      if (await ruleIsErrorOn({ rule: TEXT, folder: 'apps/terminal', file })) on.push(file);
    }

    expect(on).toEqual(OTHER_VIEWS);
  });
});

describe('input in the views', () => {
  it.each(INPUT_HOOKS)(
    'refuses %s in a view and in the views allowed to draw text',
    async (hook) => {
      const code = `import { ${hook} } from 'ink';\nvoid ${hook};\n`;

      for (const file of [...OTHER_VIEWS, ...TEXT_FILES, ...VIEW_TESTS]) {
        const messages = await reports({ code, file, rule: INPUT });

        expect(messages, `${hook} in ${file}`).toHaveLength(1);
        expect(messages[0].message).toContain('terminal interaction');
      }
    },
  );

  it.each(INPUT_HOOKS)(
    'allows %s outside the views, where the chat reads the keyboard',
    async (hook) => {
      const code = `import { ${hook} } from 'ink';\nvoid ${hook};\n`;

      for (const file of OUTSIDE_VIEWS) {
        expect(await count({ code, file, rule: INPUT }), file).toBe(0);
      }
    },
  );

  it('refuses taking Ink whole in a view, which would hide the hooks', async () => {
    const file = 'src/views/list.component.tsx';

    for (const code of [
      "import * as ink from 'ink';\nvoid ink;\n",
      "export * from 'ink';\n",
      "export const load = () => import('ink');\n",
    ]) {
      expect(await count({ code, file, rule: INPUT }), code).toBe(1);
    }
  });

  it('allows the layout components and the render function', async () => {
    const code =
      "import { Box, renderToString, Static } from 'ink';\nvoid [Box, renderToString, Static];\n";

    expect(await count({ code, file: 'src/views/list.component.tsx', rule: INPUT })).toBe(0);
  });
});

describe('output in the views', () => {
  const WRITES = [
    "process.stdout.write('x');\n",
    "process.stderr.write('x');\n",
    "console.log('x');\n",
    'const { stdout } = process;\nvoid stdout;\n',
    'const log = console;\nvoid log;\n',
    "const p = process;\np.stdout.write('x');\n",
    "process[`stdout`].write('x');\n",
    'export const holder = { log: console };\n',
    'export const list = [console];\n',
    'export const pick = flag ? console : null;\n',
  ];

  it('is refused in every view, test and fake of the views, and says to return a component', async () => {
    for (const file of [...OTHER_VIEWS, ...TEXT_FILES, ...VIEW_TESTS]) {
      for (const code of WRITES) {
        const messages = await reports({ code, file, rule: OUTPUT });

        expect(messages, `${file} ${code}`).toHaveLength(1);
        expect(messages[0].message).toContain('returns');
      }
    }
  });

  it('is not held outside the views, where the app prints', async () => {
    for (const file of OUTSIDE_VIEWS) {
      for (const code of WRITES) {
        expect(await count({ code, file, rule: OUTPUT }), `${file} ${code}`).toBe(0);
      }
    }
  });
});

describe('what the views import', () => {
  const FORBIDDEN = [
    "import { Static } from 'ink';\nvoid Static;\n",
    "import { renderToString } from 'ink';\nvoid renderToString;\n",
    "import { hyperlink } from '@earendil-works/pi-tui';\nvoid hyperlink;\n",
    "import { getCapabilities } from '@earendil-works/pi-tui';\nvoid getCapabilities;\n",
    "import { createElement } from 'react';\nexport const node = createElement('ink-text');\n",
    "export const ink = require('ink');\n",
    "import { createRequire } from 'node:module';\nvoid createRequire;\n",
  ];
  const ALLOWED = [
    "import { Box } from 'ink';\nvoid Box;\n",
    "import { visibleWidth } from '@earendil-works/pi-tui';\nvoid visibleWidth;\n",
    "import { createElement } from 'react';\nexport const node = createElement('div');\n",
  ];

  it('refuses names beyond the lists, and an Ink host element by its tag, in a view', async () => {
    for (const file of [...OTHER_VIEWS, ...TEXT_FILES]) {
      for (const code of FORBIDDEN) {
        const messages = await reports({ code, file, rule: IMPORTS });

        expect(messages, `${file} ${code}`).toHaveLength(1);
      }
    }
  });

  it('names the Ink and terminal-library names a view may take', async () => {
    const [message] = await reports({
      code: FORBIDDEN[0],
      file: 'src/views/list.component.tsx',
      rule: IMPORTS,
    });

    expect(message?.message).toContain('`Box` and `Text`');
    expect(message?.message).toContain('`visibleWidth`');
  });

  it('allows the names the views draw with', async () => {
    for (const file of [...OTHER_VIEWS, ...TEXT_FILES]) {
      for (const code of ALLOWED) {
        expect(await count({ code, file, rule: IMPORTS }), `${file} ${code}`).toBe(0);
      }
    }
  });

  it('exempts the tests and fakes of the views, which render with renderToString', async () => {
    for (const file of VIEW_TESTS) {
      for (const code of FORBIDDEN) {
        expect(await count({ code, file, rule: IMPORTS }), `${file} ${code}`).toBe(0);
      }
    }
  });

  it('is not held outside the views', async () => {
    for (const file of OUTSIDE_VIEWS) {
      for (const code of FORBIDDEN) {
        expect(await count({ code, file, rule: IMPORTS }), `${file} ${code}`).toBe(0);
      }
    }
  });
});

describe('the rules in the config', () => {
  it('put the output and import rules on the views, the import rule off in tests and fakes', async () => {
    const answers = async (rule, files) =>
      Promise.all(files.map((file) => ruleIsErrorOn({ rule, folder: 'apps/terminal', file })));
    const files = [
      'src/views/list.component.tsx',
      'src/views/view-link.component.tsx',
      'src/views/testing/ink-mount.fake.ts',
      'src/views/__tests__/view-frame.component.test.tsx',
      'src/chat/chat-session.service.ts',
    ];

    expect(await answers(OUTPUT, files)).toEqual([true, true, true, true, false]);
    expect(await answers(IMPORTS, files)).toEqual([true, true, false, false, false]);
  });

  it('are off in every other workspace', async () => {
    for (const rule of [OUTPUT, IMPORTS]) {
      for (const folder of ['apps/backend', 'apps/sheavly', 'packages/ui-react']) {
        expect(
          await ruleIsErrorOn({ rule, folder, file: 'src/views/list.component.tsx' }),
          `${rule} ${folder}`,
        ).toBe(false);
      }
    }
  });
});

describe('the earlier rules in the config', () => {
  it('are on for the terminal and off for the producer and the exceptions only', async () => {
    const answers = async (rule, files) =>
      Promise.all(files.map((file) => ruleIsErrorOn({ rule, folder: 'apps/terminal', file })));

    expect(await answers(CAST, [PRODUCER, 'src/render/render.service.ts'])).toEqual([false, true]);
    expect(
      await answers(TRUSTED, [PRODUCER, TRUSTED_CALLER, 'src/views/list.component.tsx']),
    ).toEqual([false, false, true]);
    expect(
      await answers(INPUT, ['src/views/list.component.tsx', 'src/chat/chat-session.service.ts']),
    ).toEqual([true, false]);
  });

  it('are off in every other workspace', async () => {
    for (const rule of [CAST, TRUSTED, TEXT, INPUT]) {
      for (const folder of [
        'apps/backend',
        'apps/sheavly',
        'packages/ui-react',
        'extensions/coding',
      ]) {
        expect(
          await ruleIsErrorOn({ rule, folder, file: 'src/index.ts' }),
          `${rule} ${folder}`,
        ).toBe(false);
      }
    }
  });
});
