import { describe, expect, it } from 'vitest';
import { typescriptRuleTester } from '../testing/rule-tester.fake.js';
import { ruleIsErrorOn } from '../testing/coding-rule.fake.js';
import { harnessPlugin } from '../plugin.js';

const RULE = 'no-live-frames-in-storage';
const tester = typescriptRuleTester({ ecmaVersion: 'latest', sourceType: 'module' });

/** The messages of the rule's entries, in order: import, require, member, computed member, destructuring, call. */
const IMPORT = { messageId: 'm0' };
const REQUIRE = { messageId: 'm1' };
const MEMBER = { messageId: 'm2' };
const COMPUTED = { messageId: 'm3' };
const DESTRUCTURED = { messageId: 'm4' };
const CALL = { messageId: 'm5' };

tester.run(RULE, harnessPlugin.rules[RULE], {
  valid: [
    // What a live module imports: the protocol's wire, the extension's own types, the host's errors.
    "import { MAX_LIVE_FRAME_BYTES } from '@sheavly/protocol/live/live.constants';",
    "import type { ExtensionLiveFrame } from '@sheavly/extension/live/live.types';",
    "import { SubscriptionError } from '../errors/subscription.errors.js';",
    "import { callListenerSafely } from '../ui/listener-call.utils.js';",
    "import { now } from '@sheavly/core/clock/clock.helper';",
    "import { ExtensionLiveError } from '../errors/live.errors.js';",
    // Names that only look alike: a module that is not a store, a variable, a different member.
    "import { storeless } from './storeless.utils.js';",
    "import { opening } from './open.utils.js';",
    'const slots = new Map(); slots.set(stream, frame); slots.delete(stream);',
    'hub.sink.frame(frame); subscriber.slots.clear();',
    // The sink's own `open` and a set of the streams that are open.
    'sink.open(stream); shared.open.add(name); this.#open.delete(stream);',
    'const mirror = { opened: 1, storage: 2 };',
    "const text = 'writeFile';",
    // A key that is written and not read as a member.
    'const options = { store: undefined };',
  ],
  invalid: [
    // The file system, in every spelling.
    { code: "import { writeFile } from 'node:fs/promises';", errors: [IMPORT] },
    { code: "import fs from 'node:fs';", errors: [IMPORT] },
    { code: "import fs from 'fs';", errors: [IMPORT] },
    { code: "import * as files from 'node:fs/promises';", errors: [IMPORT] },
    { code: "export { readFile } from 'node:fs/promises';", errors: [IMPORT] },
    { code: "const files = import('node:fs');", errors: [IMPORT] },
    { code: "const files = require('node:fs');", errors: [REQUIRE] },
    // The store, the channel writers, the views registry, the attachments, the workspace's files.
    {
      code: "import type { ConversationStore } from '@sheavly/core/store/store.types';",
      errors: [IMPORT],
    },
    {
      code: "import { FileConversationStore } from '@sheavly/storage/conversation-store/conversation-store.service';",
      errors: [IMPORT],
    },
    {
      code: "import { NodeChannelWriter } from '@sheavly/runtime/nodes/node-channel-writer.service';",
      errors: [IMPORT],
    },
    {
      code: "import type { ViewsRegistry } from '@sheavly/runtime/views/views-registry.service';",
      errors: [IMPORT],
    },
    {
      code: "import { AttachmentError } from '@sheavly/core/errors/attachment.errors';",
      errors: [IMPORT],
    },
    {
      code: "import type { AttachmentType } from '@sheavly/core/attachment/attachment.types';",
      errors: [IMPORT],
    },
    {
      code: "import { isInside } from '@sheavly/workspace/workspace/workspace.utils';",
      errors: [IMPORT],
    },
    // The host's folders that keep, read and replay what a conversation stores.
    {
      code: "import { ingestPromptAttachments } from '../conversations/attachments.helper.js';",
      errors: [IMPORT],
    },
    {
      code: "import { SubscriptionHub } from '../subscriptions/subscription-hub.service.js';",
      errors: [IMPORT],
    },
    { code: "import { readStoredAttachment } from './upload.helper.js';", errors: [IMPORT] },
    // A member that reaches one, read or called.
    { code: 'harness.viewsChannel?.put(view);', errors: [MEMBER] },
    { code: 'const keep = options.keepHistory;', errors: [MEMBER] },
    { code: 'await this.#store.channel({ id }).append(entry);', errors: [MEMBER] },
    { code: 'await fs.writeFile(path, bytes);', errors: [MEMBER] },
    { code: "harness['treeChannel'];", errors: [COMPUTED] },
    { code: 'const { attachments } = live;', errors: [DESTRUCTURED] },
    { code: 'function f({ store }) { return store; }', errors: [DESTRUCTURED] },
    { code: 'writeFileSync(path, bytes);', errors: [CALL] },
    { code: 'await appendFile(path, bytes);', errors: [CALL] },
  ],
});

/** Which files each package turns the rule on for. */
const on = (params) => ruleIsErrorOn({ rule: `harness/${RULE}`, ...params });

// Pinned by path: a renamed folder or a widened override changes these answers.
describe('no-live-frames-in-storage in the extension and host packages', () => {
  it('is on for the live modules of the extension package', async () => {
    for (const file of [
      'src/live/live.utils.ts',
      'src/live/live-frame-check.utils.ts',
      'src/live/live-magic.utils.ts',
      'src/live/live.types.ts',
      'src/live/live.constants.ts',
    ]) {
      expect(await on({ folder: 'packages/extension', file }), file).toBe(true);
    }
  });

  it('is on for the live modules of the host package', async () => {
    for (const file of [
      'src/live/live-frames-hub.service.ts',
      'src/live/live.types.ts',
      'src/live/live.constants.ts',
    ]) {
      expect(await on({ folder: 'packages/host', file }), file).toBe(true);
    }
  });

  it('is off elsewhere in those packages, where storing is the point, and in tests and fakes', async () => {
    for (const [folder, file] of [
      ['packages/host', 'src/conversations/keeper.service.ts'],
      ['packages/host', 'src/conversations/live-frames.helper.ts'],
      ['packages/host', 'src/live/__tests__/live-frames-hub.test.ts'],
      ['packages/host', 'src/testing/live-world.fake.ts'],
      ['packages/extension', 'src/host/extension-capabilities.service.ts'],
      ['packages/extension', 'src/live/__tests__/live-push.test.ts'],
      ['packages/extension', 'src/testing/live-world.fake.ts'],
    ]) {
      expect(await on({ folder, file }), `${folder}/${file}`).toBe(false);
    }
  });
});
