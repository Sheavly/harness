import { describe, expect, it } from 'vitest';
import { readManifest } from '@sheavly/extension/manifest/manifest.helper';
import { PNG_1X1_BASE64 } from '../../testing/attachments-run.constants.js';
import { attachmentsRun } from '../../testing/attachments-run.fake.js';

const manifest = readManifest(new URL('../../../sheavly.json', import.meta.url));
const importFile = () => Promise.resolve({ name: 'a.png', bytes: Buffer.from(PNG_1X1_BASE64) });

describe('the attachments extension', () => {
  it('contributes read_attachment alone for an app that grants no folder', async () => {
    const run = await attachmentsRun();

    expect(run.failed).toEqual([]);
    expect(run.tools).toEqual(['read_attachment']);
  });

  it('contributes attach_file too when the app grants a way to read a file', async () => {
    const run = await attachmentsRun({ importFile });

    expect(run.failed).toEqual([]);
    expect(run.tools).toEqual(['read_attachment', 'attach_file']);
  });

  it('declares exactly the tools it can contribute, the service it reads and its one grant', async () => {
    const run = await attachmentsRun({ importFile });

    expect([...(manifest.tools ?? [])].sort()).toEqual([...run.tools].sort());
    expect(manifest.services).toMatchObject({ requires: ['attachments'], provides: [] });
    expect(manifest.grants).toEqual(['attachment:read']);
    expect(manifest.dependsOn).toEqual([]);
  });

  it('is skipped, naming the missing service, for an app that keeps no attachments', async () => {
    const run = await attachmentsRun({ importFile, withoutAccess: true });

    expect(run.tools).toEqual([]);
    expect(run.skipped).toEqual([
      { extension: 'attachments', reason: 'service', missing: ['attachments'] },
    ]);
  });
});
