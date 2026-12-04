import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadPromptAttachments } from '../attachments.helper.js';
import { WorkbookStore } from '../store.service.js';

// What a stored prompt attaches is read before a run starts, so a typo in its front matter or a
// missing fixture would only show as a failed run. This reads every committed prompt's files.
const store = new WorkbookStore(path.resolve(import.meta.dirname, '../../../../../workbook'));
const withAttachments = (await store.prompts()).flatMap(({ name, attachments }) =>
  attachments ? [{ name, attachments }] : [],
);

describe('the stored prompts that attach files', () => {
  it('exist', () => {
    expect(withAttachments.length).toBeGreaterThan(0);
  });

  it.each(withAttachments)(
    '$name attaches only files that exist in workbook/attachments/ and can be sent',
    async ({ attachments }) => {
      const loaded = await loadPromptAttachments({
        dir: store.attachmentsDir,
        entries: attachments,
      });

      expect(loaded.length).toBe(attachments.length);
    },
  );

  it('every fixture is described in the folder’s README, so nobody adds a file nobody explains', () => {
    const readme = readFileSync(path.join(store.attachmentsDir, 'README.md'), 'utf8');
    const files = readdirSync(store.attachmentsDir).filter((file) => file !== 'README.md');

    expect(files.filter((file) => !readme.includes(`\`${file}\``))).toEqual([]);
  });
});
