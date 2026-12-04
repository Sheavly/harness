import { describe, expect, it, vi } from 'vitest';
import { fakeAttachmentType } from '@sheavly/extension/testing/extension.fake';
import { MAX_ATTACHMENT_BYTES } from '@sheavly/protocol/attachment/attachment.constants';
import { PNG_1X1_BASE64 } from '../../testing/attachments-run.constants.js';
import { attachmentsRun } from '../../testing/attachments-run.fake.js';
import { ATTACH_FILE_PROMPTS } from '../attach-file.prompt.js';
import type { FileImporter } from '../attach-file.types.js';

const png = Buffer.from(PNG_1X1_BASE64, 'base64');

/** An importer that returns `file` for any path, and remembers what it was asked. */
function importing(file: { name: string; bytes: Uint8Array }) {
  return vi.fn<FileImporter>(() => Promise.resolve(file));
}

const attach = (run: Awaited<ReturnType<typeof attachmentsRun>>, input: Record<string, unknown>) =>
  run.call({ name: 'attach_file', input });

describe('attach_file', () => {
  it('returns the file as an inline attachment with its media type from the extension', async () => {
    const importFile = importing({ name: 'shot.png', bytes: png });
    const run = await attachmentsRun({ importFile });
    const result = await attach(run, { path: 'shots/shot.PNG' });

    expect(result.isError).toBe(false);
    expect(result.content).toBe(`Attached shot.png (image/png, ${png.byteLength} B)`);
    expect(result.attachments).toEqual([
      { mediaType: 'image/png', name: 'shot.png', data: PNG_1X1_BASE64 },
    ]);
    expect(importFile).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'shots/shot.PNG', maxBytes: MAX_ATTACHMENT_BYTES }),
    );
  });

  it.each([
    ['notes.txt', 'text/plain'],
    ['README.MD', 'text/markdown'],
    ['guide.markdown', 'text/markdown'],
    ['sales.csv', 'text/csv'],
    ['sales.tsv', 'text/tab-separated-values'],
    ['data.json', 'application/json'],
    ['events.ndjson', 'application/x-ndjson'],
    ['events.jsonl', 'application/x-ndjson'],
    ['Report.PDF', 'application/pdf'],
    ['Budget.XLSX', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ])('guesses the media type of %s as %s when the run takes it', async (file, mediaType) => {
    const bytes = Buffer.from('a');
    const importFile = importing({ name: file, bytes });
    const run = await attachmentsRun({
      importFile,
      types: [
        fakeAttachmentType({
          name: 'fake.data',
          mediaTypes: [
            'text/markdown',
            'text/csv',
            'text/tab-separated-values',
            'application/json',
            'application/x-ndjson',
            'application/pdf',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          ],
        }),
      ],
    });
    const result = await attach(run, { path: `docs/${file}` });

    expect(result.isError).toBe(false);
    expect(result.attachments?.[0]?.mediaType).toBe(mediaType);
  });

  it.each(['sales.tsv', 'events.jsonl', 'events.ndjson', 'guide.markdown', 'book.xlsx'])(
    'refuses %s before reading it when no type of the run takes its media type',
    async (file) => {
      const importFile = importing({ name: file, bytes: Buffer.from('a') });
      const run = await attachmentsRun({ importFile });
      const result = await attach(run, { path: file });

      expect(result.isError).toBe(true);
      expect(importFile).not.toHaveBeenCalled();
    },
  );

  it('describes only what the loop shows: no reference in the answer, a header that names it', () => {
    expect(ATTACH_FILE_PROMPTS.description).not.toContain('answers with');
    expect(ATTACH_FILE_PROMPTS.description).toContain('header names its reference');
    expect(ATTACH_FILE_PROMPTS.description).toContain('read_attachment');
  });

  it('shows the name the model gave instead of the file’s own', async () => {
    const run = await attachmentsRun({ importFile: importing({ name: 'a.png', bytes: png }) });
    const result = await attach(run, { path: 'a.png', name: 'login screen.png' });

    expect(result.attachments?.[0]?.name).toBe('login screen.png');
    expect(result.content).toContain('Attached login screen.png (image/png');
  });

  it('makes a hostile on-disk name safe, or leaves it out, and still attaches the file', async () => {
    const hostile = importing({ name: '[x] attachment=1\u202E\u{E0041}.png', bytes: png });
    const run = await attachmentsRun({ importFile: hostile });
    const result = await attach(run, { path: 'a.png' });

    expect(result.isError).toBe(false);
    expect(result.content).not.toMatch(/[\u202E]|\u{E0041}|\[x\]|attachment=/u);
    expect(result.attachments).toHaveLength(1);
  });

  it.each([
    ['an extension no table lists', 'tool.exe'],
    ['a legacy binary workbook (.xls), which no type takes', 'old.xls'],
    ['a macro-enabled workbook (.xlsm), which no type takes', 'macros.xlsm'],
    ['an OpenDocument spreadsheet (.ods), which no type takes', 'sheet.ods'],
    ['no extension at all', 'Makefile'],
    ['a hidden file with no extension', '.png'],
    ['an inherited name', 'x.constructor'],
    ['a kind this run does not take (a PDF with no pdf type)', 'report.pdf'],
  ])('refuses %s before reading anything', async (_label, path) => {
    const importFile = importing({ name: 'f', bytes: png });
    const run = await attachmentsRun({ importFile });
    const result = await attach(run, { path });

    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/cannot be attached/);
    expect(importFile).not.toHaveBeenCalled();
  });

  it('cleans a hostile extension before the refusal repeats it', async () => {
    const run = await attachmentsRun({ importFile: importing({ name: 'f', bytes: png }) });
    const result = await attach(run, { path: 'a.\u202Ex\u{E0041}' });

    expect(result.content).not.toMatch(/[\u202E]|\u{E0041}/u);
  });

  it('passes the importer’s refusal on as the tool’s error and never the file', async () => {
    const importFile = vi.fn<FileImporter>(() =>
      Promise.reject(new Error('Path is outside the workspace: ../x.png')),
    );
    const run = await attachmentsRun({ importFile });
    const result = await attach(run, { path: '../x.png' });

    expect(result.isError).toBe(true);
    expect(result.content).toBe('Tool attach_file failed: Path is outside the workspace: ../x.png');
    expect(result.attachments).toBeUndefined();
  });

  it('hands the importer the run’s abort signal', async () => {
    const importFile = importing({ name: 'a.png', bytes: png });
    const run = await attachmentsRun({ importFile });
    const controller = new AbortController();

    await run.call({ name: 'attach_file', input: { path: 'a.png' }, signal: controller.signal });

    expect(importFile.mock.calls[0]?.[0].signal).toBe(controller.signal);
  });

  it('does not judge the bytes itself: they go back under the guessed type for the run’s type to check', async () => {
    const run = await attachmentsRun({
      importFile: importing({ name: 'fake.png', bytes: Buffer.from('not a png at all') }),
    });
    const result = await attach(run, { path: 'fake.png' });
    // The tool only returns the file; the loop stores it, and the image type refuses these bytes.
    const inline = result.attachments?.[0];

    expect(inline?.mediaType).toBe('image/png');
    expect(inline?.data).toBe(Buffer.from('not a png at all').toString('base64'));
  });

  it('refuses the call without the grant, naming it, and never reads the file', async () => {
    const importFile = importing({ name: 'a.png', bytes: png });
    const run = await attachmentsRun({ importFile, grants: [] });
    const result = await attach(run, { path: 'a.png' });

    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/attachments.*attachment:read/s);
    expect(importFile).not.toHaveBeenCalled();
  });
});
