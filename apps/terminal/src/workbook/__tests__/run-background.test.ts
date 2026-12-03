import { setTimeout as sleep } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { mkdtemp, readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import { commandClosed, commandOpened } from '@sheavly/client/testing/frames.fake';
import { PROMPT_MESSAGE } from '../../chat/testing/prompt-answers.fake.js';
import type { BackendWorld } from '../../testing/testing.types.js';
import { WorkbookStore } from '../store.service.js';
import { runWorkbook } from '../run.helper.js';
import { fakeRunRequest, useWorkbookRunEnvironment } from '../../testing/workbook-run.fake.js';
import { itemIdOf } from '../../testing/item-feed.fake.js';
import { childNode } from '../../testing/tree-feed.fake.js';
import { scriptedBackend, toolCallItem } from '../../testing/workbook-backend.fake.js';

// The same two replacements every workbook run test makes: the backend, and Git.
vi.mock('node:child_process', () => ({ execFileSync: vi.fn(() => '') }));
vi.mock('../../client/backend.helper.js', () => ({ connectBackend: vi.fn() }));

const request = fakeRunRequest('Start a background check, then finish');
const environment = useWorkbookRunEnvironment();

const TASK = {
  id: 't1',
  callId: 'c1',
  command: 'sleep 1',
  description: 'a background check',
  kind: 'task',
  status: 'running',
  startedAt: 0,
  output: '',
};

/** The main agent's tool item for the call that started the command `work`. */
const launch = toolCallItem({
  n: 1,
  callId: 'c1',
  end: { task: { info: TASK, nodeId: 'work', durationMs: 1 } },
});

/** What the backend tells once the command that outlived the prompt has finished. */
function deliverFinishedCommand(world: BackendWorld): void {
  const work = world.nodes.of('work');

  world.tree.closed(childNode({ id: 'work', kind: 'command', state: 'completed' }));
  work.raw(commandClosed({ name: 'work', bytes: 0 }));
  work.completed();
  // The idle conversation is woken to deliver it: a run of its own, which the prompt never carries.
  world.main.runStarted({ cause: 'wake', messageId: PROMPT_MESSAGE });
  world.main.event({
    event: {
      seq: 10,
      type: 'task_completed',
      task: { ...TASK, status: 'completed', endedAt: 1, exitCode: 0 },
    },
  });
  world.main.item({
    item: { kind: 'message', id: itemIdOf(2), text: 'WOKEN_REPLY', reason: 'completed' },
  });
  world.finish();
}

/**
 * A backend that ends the prompt while a command still runs, as the real one does when the model
 * stops without `await_tasks`. The run it then starts to deliver the finished command comes after
 * the prompt's `done`. The command runs for `commandRunsMs` in the conversation's tree; with
 * `treeFails` the tree channel fails then, as it does when the conversation is closed under the run.
 */
async function backendThatWakes(params: { commandRunsMs?: number; treeFails?: boolean } = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'workbook-background-'));

  environment.keep(root);

  const store = new WorkbookStore(path.join(root, 'workbook'));

  scriptedBackend({
    store,
    onPrompt: (world, text) => {
      const work = world.nodes.of('work');

      work.raw(commandOpened('work'));
      world.start(text);
      world.main.item({ item: launch });
      // The command runs in the conversation's tree, and finishes after the prompt ended.
      world.tree.opened(childNode({ id: 'work', kind: 'command' }));
      world.finish();
      void sleep(params.commandRunsMs ?? 300).then(() => {
        if (params.treeFails) world.tree.failed();
        else deliverFinishedCommand(world);
      });
    },
  });

  return { store };
}

describe('a run whose prompt ends while background work still runs', () => {
  // The prompt's run ends with its `done`. The woken run's text and its `done` come later: a run
  // that stopped at the prompt's end never records them. The second command runs past
  // BACKGROUND_GRACE_MS: only the tree's count keeps the run waiting for it, so a run that did not
  // read the count would end before the woken run's entries came.
  it.each([
    ['a command that ends within the grace', 300],
    ['work the tree shows running for longer than the grace', 2_200],
  ])('records the run the backend starts to deliver the finished work: %s', async (_name, ms) => {
    const { store } = await backendThatWakes({ commandRunsMs: ms });
    const result = await runWorkbook({ store, request });

    expect(result.outcome).toBe('completed');
    // The launch (a call and its task), the prompt's `done`, the task's end and the woken `done`.
    expect(result.events).toBe(5);
    expect(result.lastEvent).toBe('#4 done');
    expect(result.sessions).toBe(1);
  });

  it('fails the run, saying why, when the tree can no longer be followed while work runs', async () => {
    const { store } = await backendThatWakes({ treeFails: true });
    const result = await runWorkbook({ store, request });

    // Without the tree the counts no longer move: waiting on them would only run out.
    expect(result.outcome).toBe('failed');
    expect(result.error).toContain('The channel tree ended');
  });

  it('shows each entry once although the prompt’s entries and the followed channels both carry it', async () => {
    const { store } = await backendThatWakes();
    const result = await runWorkbook({ store, request });
    const transcript = await readFile(store.paths(result.id).transcript, 'utf8');

    expect(transcript.split('WOKEN_REPLY')).toHaveLength(2);
  });
});
