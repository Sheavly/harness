import path from 'node:path';
import { memoryTrust } from '@sheavly/coding/testing/trust.fake';
import { TrustStore } from '@sheavly/coding/trust/trust.service';
import { say } from '@sheavly/host/testing/conversations.fake';
import { useTempFolders } from '@sheavly/testing/files/temp-folders.fake';
import { scriptedProvider } from '@sheavly/testing/provider/scripted-provider.fake';
import { createBackendHarness } from '../harness/harness.helper.js';
import { askingPermissions } from './permissions.fake.js';

/**
 * Test-only: a temp folder for each test with a `project` folder in it, removed after the test, and
 * `harnessWith(options)`, a backend harness over that project that asks permissions, answers `ok`
 * and trusts through memory. `options` add to or override those. Call it in a `describe`.
 */
export function useHarnessFolder(params: { prefix: string }) {
  const folders = useTempFolders({ prefix: params.prefix, names: ['project'] });

  return {
    harnessWith: (options: Partial<Parameters<typeof createBackendHarness>[0]> = {}) => {
      const persistence = memoryTrust({ file: path.join(folders.base, 'trusted.json') });

      return createBackendHarness({
        env: {},
        title: 'Test',
        permissions: askingPermissions(),
        trustStore: new TrustStore({ persistence }),
        provider: scriptedProvider([say('ok')]),
        workspaceRoot: folders.project,
        ...options,
      });
    },
  };
}
