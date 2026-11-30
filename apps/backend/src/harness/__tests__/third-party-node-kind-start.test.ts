/**
 * Acceptance test: a third party contributes a node kind and starts a node of it through the one
 * canonical path, the background-task scope, with only `task:start`, `task:read` and `task:cancel`.
 * It reaches only exports a third party has, and is added through `createBackendHarness`.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineExtension } from '@sheavly/extension/extension/extension.utils';
import type { BackgroundTaskScope } from '@sheavly/extension/run-services/run-services.types';
import { BACKGROUND_TASKS } from '@sheavly/extension/run-services/run-services.utils';
import { finiteWork } from '@sheavly/runtime/tasks/work.utils';
import { useBackendRuns } from '../../testing/backend-run.fake.js';
import { manifestOf } from '../../testing/manifest.fake.js';

const open = useBackendRuns();
const shape = z.object({ done: z.number() });

/** A `notes` extension that contributes `notes.sync` and holds its own background-task scope. */
function notes(grants: string[]) {
  const held: { tasks?: BackgroundTaskScope } = {};
  const extension = defineExtension({
    manifest: manifestOf({
      name: 'notes',
      grants,
      workKinds: ['notes.sync'],
      services: { requires: [BACKGROUND_TASKS.name] },
    }),
    activate: ({ services }) => {
      held.tasks = services.get(BACKGROUND_TASKS);

      return {
        nodeKinds: [{ kind: 'notes.sync', version: 1, schema: shape }],
        workKinds: [{ name: 'notes.sync', description: 'Syncs notes', completion: 'finite' }],
      };
    },
  });

  return {
    extension,
    tasks: () => {
      if (!held.tasks) throw new Error('notes has not activated');

      return held.tasks;
    },
  };
}

/** Work that waits until it is cancelled, for the main session, naming its kind. */
function syncWork(params: { sessionId: Parameters<typeof finiteWork>[0]['sessionId'] }) {
  return {
    ...finiteWork({
      command: 'notes.sync',
      description: 'Syncs the notes',
      sessionId: params.sessionId,
      run: ({ signal }) =>
        new Promise((resolve) => signal.addEventListener('abort', () => resolve({ exitCode: 1 }))),
    }),
    nodeKind: 'notes.sync' as const,
  };
}

describe('a third party starts a node of a kind it contributed', () => {
  it('sees an <extension>.<name> node in the tree with the common fields, and cancels it with task:cancel', async () => {
    const third = notes(['task:start', 'task:read', 'task:cancel']);
    const harness = await open({ extensions: [third.extension] });
    const main = harness.mainSession.id;
    const task = third.tasks().start(syncWork({ sessionId: main }));
    const node = harness.nodes.list().find((each) => each.kind === 'notes.sync');

    expect(node).toMatchObject({
      kind: 'notes.sync',
      title: 'Syncs the notes',
      state: 'running',
      parent: harness.sessions.nodeIdOf(main),
    });
    expect(
      third
        .tasks()
        .list()
        .map((each) => each.id),
    ).toEqual([task.id]);

    await third.tasks().cancel(task.id);

    expect(harness.nodes.list().find((each) => each.id === node?.id)).toMatchObject({
      kind: 'notes.sync',
      state: 'cancelled',
    });
  });

  it('is refused without task:start, with the typed error every start is refused with', async () => {
    const third = notes(['task:read']);
    const harness = await open({ extensions: [third.extension] });
    const start = () => third.tasks().start(syncWork({ sessionId: harness.mainSession.id }));

    expect(start).toThrow(/task:start/);
    expect(harness.nodes.list().some((node) => node.kind === 'notes.sync')).toBe(false);
  });

  it('cannot start a kind it did not contribute, however the work is built', async () => {
    const third = notes(['task:start']);
    const harness = await open({ extensions: [third.extension] });
    const work = Object.assign(syncWork({ sessionId: harness.mainSession.id }), {
      nodeKind: 'agent',
    });

    expect(() => third.tasks().start(work)).toThrow(/cannot start a node of kind "agent"/);
    expect(harness.nodes.list().some((node) => node.kind === 'agent' && node.parent)).toBe(false);
  });
});
