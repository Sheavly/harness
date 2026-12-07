import { readdir, readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import { PROMPT_MESSAGE } from '../../chat/testing/prompt-answers.fake.js';
import { recordedRun } from '../../testing/recorded-run.fake.js';
import { useWorkbookRunEnvironment } from '../../testing/workbook-run.fake.js';
import { channelLogLine } from '../workbook.utils.js';

const environment = useWorkbookRunEnvironment();
const record = (params: { fails?: boolean; omitted?: boolean } = {}) =>
  recordedRun({ environment, ...params });

// The two replacements every workbook run test makes: Git, and the backend.
vi.mock('node:child_process', () => ({ execFileSync: vi.fn().mockReturnValue('') }));
vi.mock('../../client/backend.helper.js', () => ({ connectBackend: vi.fn().mockName('connect') }));

describe('a run recorded through the channels', () => {
  it('writes every entry of every node’s channel and of the tree, one per line, as it arrived', async () => {
    const { result, entries, lines } = await record();

    expect(result).toMatchObject({ outcome: 'completed', sessions: 2 });
    expect(new Set(entries.map((entry) => entry.channel))).toEqual(
      new Set(['tree', 'main', 'a2', 'c3']),
    );

    // The line is the entry as the channel told it: nothing wrapped, nothing left out.
    expect(lines).toEqual(entries.map((entry) => JSON.stringify(entry)));
  });

  it('writes the file byte for byte as channelLogLine forms each entry, which migrate writes too', async () => {
    const { store, result, entries } = await record();
    const bytes = await readFile(store.paths(result.id).channels, 'utf8');

    expect(bytes).toBe(entries.map((entry) => channelLogLine(entry)).join(''));
    expect(bytes.endsWith('}\n')).toBe(true);
  });

  it('keeps each channel in its own order, with the main agent’s run from its start to its end', async () => {
    const { entries } = await record();
    const main = entries.filter((entry) => entry.channel === 'main');

    expect(main.map((entry) => entry.type)).toEqual([
      'opened',
      'run_started',
      'item',
      'item',
      'event',
    ]);

    for (const channel of ['tree', 'main', 'a2']) {
      const cursors = entries
        .filter((entry) => entry.channel === channel)
        .map((entry) => Number(entry.cursor.slice(1)));

      expect(cursors).toEqual(cursors.toSorted((a, b) => a - b));
    }
  });

  it('records the sub-agent’s and the command’s channels, and the approval the tree told', async () => {
    const { entries } = await record();
    const types = (channel: string) =>
      entries.filter((entry) => entry.channel === channel).map((entry) => entry.type);

    expect(types('a2')).toEqual(['opened', 'run_started', 'item', 'closed']);
    expect(types('c3')).toEqual(['opened', 'output', 'closed']);
    expect(types('tree')).toEqual(
      expect.arrayContaining(['prompt_started', 'approval_requested', 'approval_resolved']),
    );
  });

  it('derives what the checks read into events.jsonl from the items it recorded', async () => {
    const { store, result } = await record();
    const events = await store.events(result.id);

    expect(events.map((event) => event.type)).toEqual(['tool_call_started', 'tool_result', 'done']);
    expect(result).toMatchObject({ events: 3, toolCalls: 1, toolErrors: 0, lastEvent: '#2 done' });
  });

  it('marks a tool result the channel left out in events.jsonl, and counts it in the result with its tool', async () => {
    const { store, result } = await record({ omitted: true });
    const [, toolResult] = await store.events(result.id);

    expect(toolResult).toMatchObject({ type: 'tool_result', omitted: true });
    expect(toolResult).toMatchObject({ message: { content: '' } });
    expect(result).toMatchObject({ omittedResults: 1, omittedResultTools: ['run_command'] });
    expect(await store.result(result.id)).toMatchObject({ omittedResults: 1 });
  });

  it('counts no omitted result for a run whose results were all kept', async () => {
    const { store, result } = await record();
    const [, toolResult] = await store.events(result.id);

    expect(toolResult).not.toHaveProperty('omitted');
    expect(result.omittedResults).toBe(0);
    expect(result).not.toHaveProperty('omittedResultTools');
  });

  it('saves how complete the recording is: settled, nothing read from a tail, nothing dropped', async () => {
    const { store, result } = await record();

    expect(result.capture).toEqual({ settled: true, tailedChannels: [], droppedAfterStop: 0 });
    expect((await store.result(result.id))?.capture).toEqual(result.capture);
  });

  it('does not write sessions.sse any more', async () => {
    const { store, result } = await record();
    const files = await readdir(store.paths(result.id).dir);

    expect(files).toContain('channels.jsonl');
    expect(files).not.toContain('sessions.sse');
  });

  it('records a failed run with its run_failed and done, and says why it failed', async () => {
    const { store, result, entries } = await record({ fails: true });

    expect(result.outcome).toBe('failed');
    expect(result.error).toBe(`[message ${PROMPT_MESSAGE}] model fell over`);
    expect(entries.flatMap((entry) => (entry.type === 'event' ? [entry.event.type] : []))).toEqual([
      'run_failed',
      'done',
    ]);
    expect((await store.events(result.id)).map((event) => event.type)).toContain('run_failed');
  });
});
