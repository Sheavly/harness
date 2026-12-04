import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { connectBackend } from '../../client/backend.helper.js';
import { scriptedBackend, startedOnMain } from '../../testing/workbook-backend.fake.js';
import { useWorkbookRunEnvironment } from '../../testing/workbook-run.fake.js';
import { runWorkbook } from '../run.helper.js';
import { WorkbookStore } from '../store.service.js';
import { parsePromptFile } from '../workbook.validator.js';

// The run reads no Git here, and `connectBackend` is answered by `scriptedBackend`.
vi.mock('../../client/backend.helper.js', () => ({ connectBackend: vi.fn() }));
vi.mock('node:child_process', () => ({ execFileSync: vi.fn().mockReturnValue('') }));

const environment = useWorkbookRunEnvironment();
const PNG_BYTES = Buffer.from('not really a png, the fake backend never reads it');

/** A workbook folder with `shape.png` to attach, and a fake backend that records its prompts. */
async function setup() {
  const root = await mkdtemp(path.join(tmpdir(), 'workbook-attach-'));

  environment.keep(root);

  const store = new WorkbookStore(path.join(root, 'workbook'));

  await mkdir(store.attachmentsDir, { recursive: true });
  await writeFile(path.join(store.attachmentsDir, 'shape.png'), PNG_BYTES);

  const prompts: unknown[] = [];

  scriptedBackend({
    store,
    prompt: 'look',
    onPrompt: (world, text) => {
      world.start(text);
      world.finish();
    },
    // The whole request body, to see what was sent with the text.
    handlers: (world) => ({
      sendPrompt: ({ body }) => {
        prompts.push(body);
        world.start((body as { text: string }).text);
        world.finish();

        return startedOnMain();
      },
    }),
  });

  return { store, prompts };
}

/** A request for the prompt `look`, whose front matter attaches `attachments` (flow style). */
const request = (attachments: string) => {
  const stored = parsePromptFile({
    name: 'look',
    source: `---\nattachments: ${attachments}\n---\nWhat color is it?\n`,
  });

  return {
    name: 'look',
    text: stored.text,
    stored,
    keep: false,
    trust: false,
    showModelCalls: false,
  };
};

describe('a run of a prompt with attachments', () => {
  it('sends the files inline with the prompt text, and the transcript names them without their bytes', async () => {
    const { store, prompts } = await setup();
    const result = await runWorkbook({ store, request: request("['shape.png']") });
    const transcript = await readFile(store.paths(result.id).transcript, 'utf8');

    expect(result.outcome).toBe('completed');
    expect(prompts).toEqual([
      {
        text: 'What color is it?',
        attachments: [
          {
            mediaType: 'image/png',
            name: 'shape.png',
            data: PNG_BYTES.toString('base64'),
          },
        ],
      },
    ]);
    expect(transcript).toContain(
      `→ attachments: shape.png (image/png, ${String(PNG_BYTES.length)} B)`,
    );
    expect(transcript).not.toContain(PNG_BYTES.toString('base64'));
  });

  it('sends a prompt without attachments as text alone', async () => {
    const { store, prompts } = await setup();
    const stored = parsePromptFile({ name: 'look', source: 'Hello\n' });

    await runWorkbook({
      store,
      request: {
        name: 'look',
        text: 'Hello',
        stored,
        keep: false,
        trust: false,
        showModelCalls: false,
      },
    });

    expect(prompts).toEqual([{ text: 'Hello' }]);
  });

  it('refuses a file that is missing before any run folder or backend exists', async () => {
    const { store } = await setup();

    await expect(runWorkbook({ store, request: request("['gone.png']") })).rejects.toThrow(
      /Attachment "gone.png": no such file/,
    );
    expect(connectBackend).not.toHaveBeenCalled();
    expect((await store.state()).runCount).toBe(0);
  });
});
