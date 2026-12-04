import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { useTempFolders } from '@sheavly/testing/files/temp-folders.fake';
import { modelSees, servedBackend, uploadFile } from '../../testing/served-attachments.fake.js';

// The files the workbook's attachment checks send (`workbook/attachments/`) go through the real
// backend, its real attachment types and a fake model, so a broken fixture fails here and not in a
// paid model run. Each one must be accepted, and the model must be sent the fact its check asks for.

const FIXTURES = fileURLToPath(new URL('../../../../../workbook/attachments/', import.meta.url));
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const folders = useTempFolders({ prefix: 'workbook-fixtures-', names: ['app'] });

/** What a fixture is, and the text of it a model is sent (an image is sent as a native part). */
const TEXT_FIXTURES = [
  { file: 'codename.md', mediaType: 'text/markdown', fact: 'HALCYON-7342' },
  { file: 'sales.csv', mediaType: 'text/csv', fact: 'Harbor,412' },
  { file: 'vault.pdf', mediaType: 'application/pdf', fact: 'QUARTZ-LANTERN-4471' },
  { file: 'inventory.xlsx', mediaType: XLSX, fact: 'Gaskets\\t3817' },
] as const;

const fixture = (file: string) => readFile(`${FIXTURES}${file}`);

describe('the workbook attachment fixtures', () => {
  it.each(TEXT_FIXTURES)(
    '$file is accepted as $mediaType and its fact reaches the model as text',
    async ({ file, mediaType, fact }) => {
      const world = await servedBackend(folders);
      const stored = await uploadFile({
        world,
        bytes: await fixture(file),
        mediaType,
        name: file,
      });
      const sent = await modelSees({ world, attachment: stored.attachment });

      expect(stored.name).toBe(file);
      expect(sent).toContain(fact);
    },
  );

  it('red-circle.png is a 128x128 image the model is sent as a native image part', async () => {
    const world = await servedBackend(folders);
    const stored = await uploadFile({
      world,
      bytes: await fixture('red-circle.png'),
      mediaType: 'image/png',
      name: 'red-circle.png',
    });
    const sent = await modelSees({ world, attachment: stored.attachment });

    expect(stored.facts).toEqual({ width: 128, height: 128 });
    expect(sent).toContain('data:image/png;base64,');
  });

  it('every fixture stays small: a prompt sends them inline, and a clone stays light', async () => {
    const sizes = await Promise.all(
      [...TEXT_FIXTURES.map(({ file }) => file), 'red-circle.png'].map(
        async (file) => (await fixture(file)).length,
      ),
    );

    expect(Math.max(...sizes)).toBeLessThan(5 * 1024);
  });
});
