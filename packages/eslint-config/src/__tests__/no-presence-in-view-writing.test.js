import { describe, expect, it } from 'vitest';
import { typescriptRuleTester } from '../testing/rule-tester.fake.js';
import { ruleIsErrorOn } from '../testing/coding-rule.fake.js';
import { harnessPlugin } from '../plugin.js';

const RULE = 'no-presence-in-view-writing';
const tester = typescriptRuleTester({ ecmaVersion: 'latest', sourceType: 'module' });

/** The messages of the rule's entries, in order: module, names, member, computed member, destructuring, re-export. */
const MODULE = { messageId: 'm0' };
const NAMES = { messageId: 'm1' };
const MEMBER = { messageId: 'm2' };
const COMPUTED = { messageId: 'm3' };
const DESTRUCTURED = { messageId: 'm4' };
const REEXPORT = { messageId: 'm5' };

tester.run(RULE, harnessPlugin.rules[RULE], {
  valid: [
    // What writes a view: the views sink, the policy and the pipeline.
    "import type { ExtensionViewsSink, UiCapability } from './ui.types.js';",
    "import { checkedComponent } from './ui-pipeline.utils.js';",
    // What the composition imports: the holder of the switches, and the type of the host's option.
    "import { createExtensionPresences } from '../ui/ui-presence.utils.js';",
    "import type { ExtensionPresenceOption } from './ui.types.js';",
    'const result = target.registry.put({ ...header, root });',
    'ui.put(params); ui.notify(params);',
    // A name that only looks alike, a variable, a key that is written and not read, a type.
    "import { presenceOf } from '../testing/presence-source.fake.js';",
    "import { PresentationMode } from './mode.types.js';",
    'const label = presenter.present(view);',
    'const presence = copy(snapshot);',
    "const written = { presence: 1, onPresence: 'x' };",
    'type Reads = { presence: () => number; onPresence: () => void };',
    "const key = ui['present'];",
    'const { put, notify } = ui;',
  ],
  invalid: [
    // The module that builds `presence` and `onPresence`, however it is reached.
    {
      code: "import { createUiPresence } from './ui-presence.utils.js';",
      errors: [NAMES],
    },
    { code: "import * as reads from './ui-presence.utils.js';", errors: [MODULE] },
    { code: "import reads from './ui-presence.utils.js';", errors: [MODULE] },
    {
      code: "import { copiedPresence } from '@sheavly/extension/ui/ui-presence.utils';",
      errors: [NAMES],
    },
    { code: "export { x } from './ui-presence.utils.js';", errors: [MODULE] },
    { code: "const loaded = import('./ui-presence.utils.js');", errors: [MODULE] },
    // The presence types and the host's option: what a reader of the source holds.
    {
      code: "import type { ExtensionPresenceSource } from './ui.types.js';",
      errors: [NAMES],
    },
    { code: "import type { Presence } from './ui.types.js';", errors: [NAMES] },
    {
      code: "import type { PresenceCapability, UiCapability } from './ui.types.js';",
      errors: [NAMES],
    },
    { code: "import { type PresenceListener } from './ui.types.js';", errors: [NAMES] },
    // A call.
    { code: 'const attached = context.ui.presence();', errors: [MEMBER] },
    { code: 'const stop = ui.onPresence(listener);', errors: [MEMBER] },
    { code: 'const stop = options.ui.onPresence?.(listener);', errors: [MEMBER] },
    { code: 'const attached = ui?.presence();', errors: [MEMBER] },
    // A read that is not a call: an alias, a member of this, the host's option.
    { code: 'const read = ui.presence;', errors: [MEMBER] },
    { code: 'const listen = ui.onPresence;', errors: [MEMBER] },
    { code: 'const source = this.#options.presence;', errors: [MEMBER] },
    { code: 'run({ presence: params.presence });', errors: [MEMBER] },
    // A computed key.
    { code: "const read = ui['presence'];", errors: [COMPUTED] },
    { code: "const stop = ui['onPresence'](listener);", errors: [COMPUTED] },
    // A destructuring, in a declaration, a parameter or a computed key.
    { code: 'const { presence } = ui;', errors: [DESTRUCTURED] },
    { code: 'const { onPresence: listen } = ui;', errors: [DESTRUCTURED] },
    { code: "const { ['presence']: read } = ui;", errors: [DESTRUCTURED] },
    { code: 'function f({ presence }) { return presence; }', errors: [DESTRUCTURED] },
    { code: 'const { put, notify, presence = fallback } = ui;', errors: [DESTRUCTURED] },
    // A re-export of the name.
    { code: "export { presence } from './elsewhere.js';", errors: [REEXPORT] },
    { code: "export { onPresence as listen } from './elsewhere.js';", errors: [REEXPORT] },
  ],
});

const EXTENSION = 'packages/extension';
const on = (file) => ruleIsErrorOn({ rule: `harness/${RULE}`, folder: EXTENSION, file });

// Pinned by path: a renamed module or a widened override changes these answers.
describe('no-presence-in-view-writing in the extension package', () => {
  it('is on for the code that writes a view: the pipeline, the checks and the types', async () => {
    for (const file of [
      'src/ui/ui.utils.ts',
      'src/ui/ui-pipeline.utils.ts',
      'src/ui/ui-header.utils.ts',
      'src/ui/ui-authored.utils.ts',
      'src/ui/ui-wire.utils.ts',
      'src/ui/ui.types.ts',
      'src/ui/ui.constants.ts',
    ]) {
      expect(await on(file), file).toBe(true);
    }
  });

  it('is on for the host code that composes the two into `context.ui`, and for the rest of the package', async () => {
    for (const file of [
      'src/host/extension-capabilities.service.ts',
      'src/host/extension-host.service.ts',
      'src/host/extension-host.types.ts',
      'src/extension/extension.utils.ts',
      'src/emit/emit.utils.ts',
    ]) {
      expect(await on(file), file).toBe(true);
    }
  });

  it('is off only in the module that builds presence', async () => {
    expect(await on('src/ui/ui-presence.utils.ts')).toBe(false);
    expect(await on('src/ui/ui-presence-other.utils.ts')).toBe(true);
  });

  it('is off in tests and fakes, which read presence to check it and to drive it', async () => {
    for (const file of [
      'src/ui/__tests__/ui-presence.test.ts',
      'src/host/__tests__/x.test.ts',
      'src/testing/ui-world.fake.ts',
      'src/testing/presence-source.fake.ts',
    ]) {
      expect(await on(file), file).toBe(false);
    }
  });
});
