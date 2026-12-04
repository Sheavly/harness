import { describe, expect, it, vi } from 'vitest';
import { recordedRun } from '../../testing/recorded-run.fake.js';
import { useWorkbookRunEnvironment } from '../../testing/workbook-run.fake.js';
import { runReplay } from '../testing/replay-run.fake.js';

// A recorded run needs the same two replacements as every workbook run test.
vi.mock('node:child_process', () => ({ execFileSync: vi.fn(() => 'abc1234') }));
vi.mock('../../client/backend.helper.js', () => ({ connectBackend: vi.fn(async () => undefined) }));

const environment = useWorkbookRunEnvironment();

describe('replaying a run the workbook recorded', () => {
  it('draws it from the folder it saved, as the chat draws a conversation, with nothing to say', async () => {
    const { store, result } = await recordedRun({ environment });
    const { out, warned } = await runReplay({ folder: store.paths(result.id).dir });

    expect(warned).toBe('');
    expect(out).toContain('Looking.');
    expect(out).toContain('ok');
    expect(out).not.toContain('Found a.ts.');
  });

  it('draws a failed run with its failure', async () => {
    const { store, result } = await recordedRun({ environment, fails: true });
    const { out } = await runReplay({ folder: store.paths(result.id).dir });

    expect(out).toContain('model fell over');
  });

  it('writes with --json the lines the run saved', async () => {
    const { store, result, entries } = await recordedRun({ environment });
    const { out } = await runReplay({
      folder: store.paths(result.id).dir,
      options: { json: true },
    });

    expect(out.split('\n').filter(Boolean)).toHaveLength(entries.length);
  });
});
