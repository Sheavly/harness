import path from 'node:path';
import { ESLint, Linter } from 'eslint';
import { describe, expect, it } from 'vitest';
import { storedLogConfinement } from '../stored-log-confinement.js';
import { sourceFilesUnder } from '../testing/source-files.fake.js';

const HOST = path.resolve(import.meta.dirname, '../../../host');
const PROPERTIES = 'no-restricted-properties';
const IMPORTS = 'no-restricted-imports';
const hostConfig = new ESLint({ cwd: HOST });

// Plain JavaScript is enough: the rule looks at a member access or an import, not at types.
const broken = (code) =>
  new Linter().verify(code, { rules: storedLogConfinement.rules }).map(({ ruleId }) => ruleId);

// What the host's real config makes of the rule for `file`: `[2, ...options]` when it is an error.
const entryFor = async (file, rule = PROPERTIES) =>
  (await hostConfig.calculateConfigForFile(path.join(HOST, file)))?.rules[rule];

const confined = [2, ...storedLogConfinement.rules[PROPERTIES].slice(1)];
const confinedImports = [2, ...storedLogConfinement.rules[IMPORTS].slice(1)];

describe('storedLogConfinement', () => {
  it.each([
    'const log = await SessionRegistry.readStoredLog(store.entries(id));',
    'const read = SessionRegistry.readStoredLog;',
  ])('rejects reading the stream to restore: %s', (code) => {
    expect(broken(code)).toEqual([PROPERTIES]);
  });

  it.each([
    "import { readStoredLog } from '@sheavly/runtime/sessions/stored-log.helper';",
    "import * as reader from '@sheavly/runtime/sessions/stored-log.helper';",
  ])('rejects importing the stream reader from its file: %s', (code) => {
    expect(broken(code)).toEqual([IMPORTS]);
  });

  it.each([
    "import { readRestoredLog } from '@sheavly/runtime/sessions/channel-restore.helper';",
    "import { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';",
  ])('accepts importing what restores from the channels: %s', (code) => {
    expect(broken(code)).toEqual([]);
  });

  it.each([
    'const log = await SessionRegistry.readRestoredLog({ store, id, resumedTree });',
    'const next = await store.entries(id).next();',
    'const log = await other.readStoredLog(store);',
  ])('accepts restoring from the channels and what is not the registry’s: %s', (code) => {
    expect(broken(code)).toEqual([]);
  });

  it('holds, with its own options, for every host reopen source file but the comparison’s', async () => {
    const sources = sourceFilesUnder({ root: HOST, folder: 'src/conversations' }).filter(
      (file) => file.endsWith('.ts') && !file.includes('__tests__'),
    );

    expect(sources).toContain('src/conversations/stored-conversation.helper.ts');

    for (const file of sources) {
      const comparison = file === 'src/conversations/restore-compare.helper.ts';

      expect(await entryFor(file), file).toEqual(comparison ? undefined : confined);
      expect(await entryFor(file, IMPORTS), file).toEqual(comparison ? undefined : confinedImports);
    }
  });

  it('is off for the tests, which compare against the stream, and for the rest of the host', async () => {
    for (const file of [
      'src/conversations/__tests__/restore-differential.test.ts',
      'src/host/host.helper.ts',
      'src/subscriptions/subscription.service.ts',
    ]) {
      expect(await entryFor(file), file).toBeUndefined();
    }
  });
});
