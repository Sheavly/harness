import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MemoryAttachments } from '@sheavly/core/attachment/memory-attachments.service';
import { runTool } from '@sheavly/core/tool/tool.helper';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { useBackendRuns } from '../../testing/backend-run.fake.js';

const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

const open = useBackendRuns();

type Run = Awaited<ReturnType<typeof open>>;

const call = (run: Run, name: string, input: Record<string, unknown>) =>
  runTool({
    tools: run.tools,
    call: {
      id: callIdSchema.parse('1'),
      name,
      input: { description: `calling ${name}`, ...input },
    },
    signal: new AbortController().signal,
  });

describe('the attachment tools in a backend run', () => {
  it('gives every run read_attachment and attach_file, whatever else it holds', async () => {
    const run = await open({ extensions: [] });
    const names = run.tools.map((tool) => tool.name);

    expect(names).toEqual(expect.arrayContaining(['read_attachment', 'attach_file']));
    expect(run.skippedExtensions).toEqual([]);
  });

  it('reads the conversation’s own store through read_attachment, and no other store', async () => {
    const store = new MemoryAttachments();
    const run = await openRunWith({ store });

    expect(run.attachmentStore).toBe(store);

    // The core takes images only: a run with no type for text names such a file without a text form.
    const mine = await store.put({ bytes: Buffer.from(PIXEL), mediaType: 'image/png' });
    const other = await new MemoryAttachments().put({
      bytes: Buffer.from(PIXEL),
      mediaType: 'image/png',
    });
    const own = await call(run, 'read_attachment', { attachment: mine.attachment });
    const foreign = await call(run, 'read_attachment', { attachment: other.attachment });

    expect(own.content).toContain('no text form');
    expect(foreign.content).toMatch(/^\[Not found/);
  });

  it('attaches a file of the workspace and refuses a secret, a path outside and a link out', async () => {
    const run = await openRunWith({});
    const { root } = run.workspace;

    await mkdir(path.join(root, 'shots'), { recursive: true });
    await writeFile(path.join(root, 'shots', 'login.png'), PIXEL);
    await writeFile(path.join(root, '.env.png'), PIXEL);
    await writeFile(path.join(path.dirname(root), 'outside.png'), PIXEL);

    const attached = await call(run, 'attach_file', { path: 'shots/login.png' });

    expect(attached.isError).toBe(false);
    expect(attached.content).toBe(`Attached login.png (image/png, ${PIXEL.byteLength} B)`);
    expect(attached.attachments).toEqual([
      { mediaType: 'image/png', name: 'login.png', data: PIXEL.toString('base64') },
    ]);

    for (const refused of ['.env.png', '../outside.png', '/etc/passwd.png']) {
      const result = await call(run, 'attach_file', { path: refused });

      expect(result.isError, refused).toBe(true);
      expect(result.attachments).toBeUndefined();
    }
  });

  it('refuses a kind the run’s types do not take before reading the file', async () => {
    const run = await openRunWith({});

    await writeFile(path.join(run.workspace.root, 'report.docx'), 'docx');

    const result = await call(run, 'attach_file', { path: 'report.docx' });

    expect(result.isError).toBe(true);
    expect(result.content).toContain('This run does not take .docx files');
  });

  it('takes an .xlsx, since every run has the spreadsheet extension', async () => {
    const run = await openRunWith({});

    await writeFile(path.join(run.workspace.root, 'report.xlsx'), 'not read here');

    const result = await call(run, 'attach_file', { path: 'report.xlsx' });

    expect(result.isError).toBe(false);
    expect(result.attachments?.[0]?.mediaType).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
  });

  it.each(['old.xls', 'macros.xlsm', 'sheet.ods'])(
    'refuses %s before reading it: legacy, macro-enabled and OpenDocument workbooks are not taken',
    async (file) => {
      const run = await openRunWith({});

      await writeFile(path.join(run.workspace.root, file), 'x');

      const result = await call(run, 'attach_file', { path: file });

      expect(result.isError).toBe(true);
      expect(result.content).toMatch(/cannot be attached/);
    },
  );

  it('takes a .pdf, since every run has the pdf extension', async () => {
    const run = await openRunWith({});

    await writeFile(path.join(run.workspace.root, 'report.pdf'), '%PDF-1.7\n%%EOF');

    const result = await call(run, 'attach_file', { path: 'report.pdf' });

    expect(result.isError).toBe(false);
    expect(result.attachments?.[0]?.mediaType).toBe('application/pdf');
  });
});

/** A run in a fresh workspace, over `store` when one is given. */
function openRunWith(params: { store?: MemoryAttachments }) {
  return open({ extensions: [], attachmentStore: params.store });
}
