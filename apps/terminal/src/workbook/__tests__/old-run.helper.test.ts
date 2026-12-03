import { writeFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../../testing/run-script-channels.fake.js';
import { useTempWorkspace } from '@sheavly/workspace/testing/temp-workspace.fake';
import { showRun, stepRun } from '../inspect.helper.js';
import { eventObservations, judgeRun } from '../check.utils.js';
import { WorkbookStore } from '../store.service.js';
import { runId } from '../workbook.utils.js';

const temp = useTempWorkspace({ prefix: 'workbook-old-run-', perTest: true, files: {} });

/**
 * A run saved before channels: the old stream's raw bytes in `sessions.sse` and its events, one per
 * line, in `events.jsonl`, as the recorder of that time wrote them.
 */
async function savedOldRun() {
  const store = new WorkbookStore(temp.root);
  const paths = await store.beginRun({ id: (number) => runId({ number, prompt: 'old' }) });
  const { events } = scriptedRun();

  await writeFile(paths.events, events.map((event) => `${JSON.stringify(event)}\n`).join(''));
  await writeFile(paths.sessions, 'event: entry\nid: 0\ndata: {"seq":0}\n\n');
  await writeFile(paths.transcript, 'house-rules added context\n');
  await writeFile(
    paths.result,
    JSON.stringify({
      outcome: 'completed',
      endedAt: 2,
      durationMs: 1,
      events: events.length,
      modelCalls: 0,
      toolCalls: 3,
      toolErrors: 1,
      sessions: 1,
      messages: 0,
    }),
  );
  await writeFile(
    paths.meta,
    JSON.stringify({
      id: paths.id,
      prompt: 'old',
      text: 'Do it',
      startedAt: 0,
      adapter: 'openai',
      model: 'fake',
      workspace: '/tmp/x',
      mainSession: 'main',
    }),
  );

  return { store, id: paths.id, events };
}

describe('a run saved before channels', () => {
  it('still has its checks judged from the events it saved', async () => {
    const { store, id, events } = await savedOldRun();
    const read = await store.events(id);
    const observed = {
      transcript: 'house-rules added context',
      reply: '',
      outcome: 'completed',
      adapter: 'openai',
      ...eventObservations(read),
    };

    expect(read).toEqual(events);
    // Its events carry no marker, so no result of it is taken for one that was left out.
    expect(observed.omittedResults).toEqual([]);
    expect(
      judgeRun({
        expectation: { expect: { toolResults: { web_fetch: ['NEEDLE'] } } },
        observed,
      }),
    ).toEqual([]);
    expect(
      judgeRun({
        expectation: {
          expect: {
            tools: ['run_command', 'start_agent'],
            events: ['text_delta', 'tool_batch', 'task_running', 'done'],
            toolErrors: { read_file: ['File not found'] },
            contextHooks: ['notes'],
          },
        },
        observed,
      }),
    ).toEqual([]);
  });

  it('shows its summary and files, with sessions.sse among them, and steps through its events', async () => {
    const { store, id } = await savedOldRun();
    let shown = '';

    await showRun({ store, id, write: (text) => (shown += text) });
    expect(shown).toContain('sessions.sse');
    expect(shown).toContain('events.jsonl');
    expect(shown).not.toContain('channels.jsonl');
    expect(shown).not.toContain('recording');

    let stepped = '';

    await stepRun({ store, id, write: (text) => (stepped += text) });
    expect(stepped).toContain('tool_call_started');
    expect(stepped).toContain('done');
  });
});
