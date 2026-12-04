import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { WorkbookNotFoundError } from '../../errors/workbook.errors.js';
import { useTempFolders } from '../../testing/temp-folders.fake.js';
import { showRun } from '../inspect.helper.js';
import { WorkbookStore } from '../store.service.js';
import { runId } from '../workbook.utils.js';

const temp = useTempFolders();

/** A workbook with one saved run, and a folder beside `runs/` that no run name may reach. */
async function workbookWithARun() {
  const root = await temp.make('workbook-names');
  const store = new WorkbookStore(path.join(root, 'workbook'));
  const run = await store.beginRun({ id: (number) => runId({ number, prompt: 'demo' }) });

  await mkdir(path.join(root, 'workbook', 'secret'), { recursive: true });
  await writeFile(path.join(root, 'workbook', 'secret', 'result.json'), '{}');
  await store.finishRun({ id: run.id, prompt: 'demo' });

  return { store, run };
}

describe('naming a run', () => {
  it.each([
    '..',
    '.',
    '../secret',
    '../../etc',
    '..\\secret',
    '/etc',
    'secret',
    'demo/../../secret',
    '0001-demo/..',
    '\u0000',
  ])('finds no run for %j, so nothing outside runs/ is read for it', async (name) => {
    const { store } = await workbookWithARun();

    await expect(store.resolveRun(name)).rejects.toBeInstanceOf(WorkbookNotFoundError);
  });

  it('shows a run only by an id the runs folder holds', async () => {
    const { store, run } = await workbookWithARun();
    let shown = '';

    await showRun({
      store,
      id: await store.resolveRun('1'),
      write: (text) => (shown += text),
    });

    expect(shown).toContain(`Run ${run.id}`);
    await expect(store.resolveRun('../secret')).rejects.toThrow('No run "../secret"');
  });
});
