import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkWorkbook } from '../check.helper.js';
import { runWorkbook } from '../run.helper.js';
import { WorkbookStore } from '../store.service.js';
import { runIdSchema } from '../workbook.validator.js';

vi.mock('../run.helper.js', () => ({ runWorkbook: vi.fn() }));

let root = '';

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.mocked(runWorkbook).mockReset();
  if (root) await rm(root, { recursive: true, force: true });
});

async function storeForCheck() {
  root = await mkdtemp(path.join(tmpdir(), 'workbook-attempt-'));

  const store = new WorkbookStore(root);
  const step = { run: {}, expect: { reply: ['OK'] } };
  const check = {
    areas: ['apps/terminal/src/workbook'],
    steps: [{ ...step, forbid: { tools: ['run_command'] } }, step],
  };

  await mkdir(path.join(root, 'prompts'));
  await writeFile(
    path.join(root, 'prompts', 'fixture.md'),
    `---\ncheck: ${JSON.stringify(check)}\n---\nCheck the fixture`,
  );
  await writeFile(
    path.join(root, 'run-sources.json'),
    JSON.stringify({ include: ['apps/terminal/src/'], exclude: ['__tests__'] }),
  );

  return store;
}

/** A finished run of the fixture on disk, as the recorder leaves one, answering `reply`. */
async function saveRun(params: {
  store: WorkbookStore;
  reply: string;
  /** What the run's result says of its recording; none, as a run saved before it. */
  recording?: object;
  /** The lines of `events.jsonl`. */
  events?: object[];
}) {
  const { store, reply, recording = {}, events = [] } = params;
  const paths = await store.beginRun({
    id: (number) => `${number.toString().padStart(4, '0')}-fixture`,
  });
  const result = {
    outcome: 'completed' as const,
    endedAt: 0,
    durationMs: 0,
    events: events.length,
    modelCalls: 0,
    toolCalls: 0,
    toolErrors: 0,
    sessions: 1,
    messages: 1,
    ...recording,
  };
  const meta = {
    id: paths.id,
    prompt: 'fixture',
    text: 'Check',
    startedAt: 0,
    adapter: 'fake',
    model: 'fake',
    workspace: store.runWorkspaceDir('fixture'),
    mainSession: 'main',
  };

  await Promise.all([
    writeFile(paths.meta, JSON.stringify(meta)),
    writeFile(paths.result, JSON.stringify(result)),
    writeFile(
      paths.messages,
      JSON.stringify([{ role: 'assistant', content: reply, toolCalls: [] }]),
    ),
    writeFile(paths.events, events.map((event) => `${JSON.stringify(event)}\n`).join('')),
    writeFile(paths.transcript, ''),
  ]);

  return { ...result, id: paths.id };
}

/** Runs the check of the fixture over runs saved as `save` makes them; returns how it ended. */
async function checkSavedRuns(save: (store: WorkbookStore) => ReturnType<typeof saveRun>) {
  vi.stubEnv('BACKEND_URL', '');

  const store = await storeForCheck();
  const output: string[] = [];

  vi.mocked(runWorkbook).mockImplementation(() => save(store));

  const ended = await checkWorkbook({
    store,
    names: ['fixture'],
    all: false,
    write: (text) => output.push(text),
  });

  return { ended, report: output.join('') };
}

const INCOMPLETE = { capture: { settled: false, tailedChannels: ['c3'], droppedAfterStop: 0 } };

describe('check verdicts over an incomplete recording', () => {
  it('fails a run whose recording is incomplete though everything it expects is there, saying why', async () => {
    const { ended, report } = await checkSavedRuns((store) =>
      saveRun({ store, reply: 'OK', recording: INCOMPLETE }),
    );

    expect(ended).toBe('failed');
    expect(report).toContain(
      'recording incomplete: the channels had not delivered their last entries',
    );
    expect(report).toContain('recording incomplete: c3 read from its tail, not its start');
  });

  it('passes a run whose recording is whole, and one saved before recordings said so', async () => {
    const whole = { capture: { settled: true, tailedChannels: [], droppedAfterStop: 0 } };

    expect(
      (await checkSavedRuns((store) => saveRun({ store, reply: 'OK', recording: whole }))).ended,
    ).toBe('passed');
    expect((await checkSavedRuns((store) => saveRun({ store, reply: 'OK' }))).ended).toBe('passed');
  });
});

describe('check attempt authorization and cleanup', () => {
  it('narrows no-command steps, forwards ordinary steps, and removes trust files on both attempts', async () => {
    vi.stubEnv('BACKEND_URL', '');

    const store = await storeForCheck();
    const trustFiles: string[] = [];
    const captured: (readonly string[])[] = [];

    vi.mocked(runWorkbook).mockImplementation(async (params) => {
      expect(params.checkContext).toBeDefined();
      expect(params.trustFile).toBeDefined();
      trustFiles.push(params.trustFile ?? '');
      captured.push(params.checkContext?.approvedCommands ?? []);
      await writeFile(params.trustFile ?? '', '{"fixture":true}');

      return saveRun({ store, reply: trustFiles.length === 1 ? 'missing marker' : 'OK' });
    });

    const output: string[] = [];
    const ended = await checkWorkbook({
      store,
      names: ['fixture'],
      all: false,
      approvedCommands: ['node'],
      write: (text) => output.push(text),
    });

    expect(ended).toBe('passed');
    expect(captured).toEqual([[], ['node'], [], ['node']]);
    expect(new Set(trustFiles).size).toBe(2);
    expect(output.join('')).toContain('passed on retry');
    await Promise.all(
      trustFiles.map((file) =>
        expect(access(path.dirname(file))).rejects.toMatchObject({ code: 'ENOENT' }),
      ),
    );
  });

  it('removes attempt scratch when a run fails, without retrying an unknown backend failure', async () => {
    vi.stubEnv('BACKEND_URL', '');

    const store = await storeForCheck();
    let trustFile = '';

    vi.mocked(runWorkbook).mockImplementation(async (params) => {
      trustFile = params.trustFile ?? '';
      await writeFile(trustFile, '{"fixture":true}');
      throw new Error('backend failed');
    });

    await expect(
      checkWorkbook({
        store,
        names: ['fixture'],
        all: false,
        approvedCommands: ['node'],
        write: () => undefined,
      }),
    ).rejects.toThrow('backend failed');
    await expect(access(path.dirname(trustFile))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(runWorkbook).toHaveBeenCalledOnce();
  });

  it('ends as interrupted, neither passed nor failed, when Ctrl+C stops a run', async () => {
    vi.stubEnv('BACKEND_URL', '');

    const store = await storeForCheck();

    vi.mocked(runWorkbook).mockResolvedValue({
      outcome: 'interrupted',
      endedAt: 0,
      durationMs: 0,
      events: 0,
      modelCalls: 0,
      toolCalls: 0,
      toolErrors: 0,
      sessions: 1,
      messages: 0,
      id: runIdSchema.parse('0001-fixture'),
    });

    const ended = await checkWorkbook({
      store,
      names: ['fixture'],
      all: false,
      write: () => undefined,
    });

    expect(ended).toBe('interrupted');
    // No retry and no further step after a stopped run.
    expect(runWorkbook).toHaveBeenCalledOnce();
  });

  it('fails closed before reading prompts or calling a backend when externally attached', async () => {
    vi.stubEnv('BACKEND_URL', 'http://external.test');

    const store = await storeForCheck();
    const prompts = vi.spyOn(store, 'prompts');

    await expect(
      checkWorkbook({ store, names: ['fixture'], all: false, write: () => undefined }),
    ).rejects.toThrow(/own backend/);
    expect(prompts).not.toHaveBeenCalled();
    expect(runWorkbook).not.toHaveBeenCalled();
  });
});
