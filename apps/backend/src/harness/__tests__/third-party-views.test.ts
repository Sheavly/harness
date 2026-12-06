/**
 * Acceptance test: a third party shows, updates and closes a view with `context.ui`, held to the
 * `ui` section of its manifest, through a real backend harness whose views channel is stored. What
 * it did is read back from the stored channel a client is served, and checked with the protocol's
 * schemas and fold. It reaches only exports a third party has.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ExtensionUiError } from '@sheavly/extension/errors/ui.errors';
import { defineExtension } from '@sheavly/extension/extension/extension.utils';
import type { ExtensionUi } from '@sheavly/extension/ui/ui.types';
import type { BackgroundTaskScope } from '@sheavly/extension/run-services/run-services.types';
import { BACKGROUND_TASKS } from '@sheavly/extension/run-services/run-services.utils';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { viewsChannelEntrySchema } from '@sheavly/protocol/views/views-channel.validator';
import { applyViewEntry, emptyViews } from '@sheavly/protocol/views/views.utils';
import { useBackendRuns } from '../../testing/backend-run.fake.js';
import { manifestOf } from '../../testing/manifest.fake.js';
import { openWithViews, startNodeOfKind } from '../../testing/views-run.fake.js';

const open = useBackendRuns();
const shape = z.object({ done: z.number() });

/** An extension called `name` that may put `<name>.board` on a panel, holding its `context.ui`. */
function extensionNamed(name: string) {
  const held: { ui?: ExtensionUi; tasks?: BackgroundTaskScope } = {};
  const extension = defineExtension({
    manifest: manifestOf({
      name,
      grants: ['task:start', 'task:read'],
      workKinds: [`${name}.sync`],
      services: { requires: [BACKGROUND_TASKS.name] },
      ui: { views: [`${name}.board`], surfaces: ['panel', 'notification'] },
    }),
    activate: ({ ui: context, services }) => {
      held.ui = context;
      held.tasks = services.get(BACKGROUND_TASKS);

      return {
        nodeKinds: [{ kind: `${name}.sync`, version: 1, schema: shape }],
        workKinds: [{ name: `${name}.sync`, description: 'Syncs', completion: 'finite' }],
      };
    },
  });

  return {
    extension,
    kind: `${name}.board`,
    ui: () => {
      if (!held.ui) throw new Error(`${name} has not activated`);

      return held.ui;
    },
    tasks: () => {
      if (!held.tasks) throw new Error(`${name} has not activated`);

      return held.tasks;
    },
  };
}

/** A run of `notes` and `other` whose channels are stored, and the stored views channel. */
async function running() {
  const notes = extensionNamed('notes');
  const other = extensionNamed('other');
  const { harness, storedViews } = await openWithViews({
    open,
    extensions: [notes.extension, other.extension],
  });
  const notesNode = () =>
    startNodeOfKind({
      tasks: notes.tasks(),
      sessionId: harness.mainSession.id,
      kind: 'notes.sync',
    });

  return { harness, notes, other, stored: storedViews, notesNode };
}

/** What `put` takes as a view: the authoring shape (plain JSON; `@sheavly/ui`'s builders make the same). */
type Authored = Parameters<ExtensionUi['put']>[0]['view'];

const progress = (done: number): Authored => ({
  type: 'progress',
  id: 'bar',
  value: { done, total: 10 },
  state: 'running',
});

const board = (done: number): Authored => ({
  type: 'stack',
  id: 'root',
  children: [
    progress(done),
    { type: 'log', id: 'out', lines: [{ text: '\u001b[32mok\u001b[0m' }], ansi: 'sgr' },
  ],
});

describe('a third party shows a view', () => {
  it('puts, patches and closes it, and a client reads wire shapes only', async () => {
    const { notes, stored } = await running();
    const handle = notes
      .ui()
      .put({ key: 'board', kind: notes.kind, surface: 'panel', title: 'Notes', view: board(1) });

    await stored();
    handle.replace('bar', progress(6));
    handle.append('out', [{ text: '\u001b[31mfailed\u001b[0m' }]);
    await stored();
    handle.close();

    const entries = await stored();
    const parsed = entries.map((entry) => viewsChannelEntrySchema.parse(entry));

    expect(parsed.map(({ type }) => type)).toEqual([
      'opened',
      'view_put',
      'view_patch',
      'view_removed',
    ]);
    expect(parsed[1]).toMatchObject({
      owner: { by: 'extension', extension: 'notes' },
      key: 'board',
      kind: 'notes.board',
      surface: 'panel',
      title: 'Notes',
    });
    expect(JSON.stringify(entries)).not.toContain('\u001b');

    let views = emptyViews();

    for (const entry of parsed) {
      const folded = applyViewEntry({ views, entry });

      if (!folded.ok) throw new Error('a stored entry does not fold');

      views = folded.views;
    }

    expect(views.views).toEqual([]);
  });

  it('refuses a view the manifest does not declare, and nothing is written', async () => {
    const { notes, stored } = await running();
    const refused = (call: () => unknown) => {
      try {
        call();
      } catch (caughtError) {
        return caughtError;
      }

      return undefined;
    };
    const kind = refused(() =>
      notes
        .ui()
        .put({ key: 'a', kind: 'notes.other', surface: 'panel', title: 'T', view: board(1) }),
    );
    const surface = refused(() => notes.ui().put({ key: 'a', surface: 'status', view: board(1) }));
    const action = refused(() =>
      notes.ui().put({
        key: 'a',
        surface: 'panel',
        title: 'T',
        view: { type: 'button', id: 'go', label: 'Go', action: { name: 'not-served' } },
      }),
    );

    expect(kind).toBeInstanceOf(ExtensionUiError);
    expect(kind).toMatchObject({
      failure: 'undeclared',
      issues: [{ code: 'undeclared_view_kind' }],
    });
    expect(surface).toMatchObject({
      failure: 'undeclared',
      issues: [{ code: 'undeclared_surface' }],
    });
    expect(action).toMatchObject({
      failure: 'undeclared',
      issues: [{ code: 'undeclared_action' }],
    });
    expect((await stored()).map(({ type }) => type)).toEqual(['opened']);
  });

  it('writes each extension’s views under its own name and lets neither touch the other’s', async () => {
    const { notes, other, stored } = await running();
    const first = notes.ui().put({ key: 'board', surface: 'panel', title: 'N', view: board(1) });

    other.ui().put({ key: 'board', surface: 'panel', title: 'O', view: board(2) });
    first.close();

    const entries = (await stored()).map((entry) => viewsChannelEntrySchema.parse(entry));
    const removed = entries.filter(({ type }) => type === 'view_removed');

    expect(removed).toHaveLength(1);
    expect(removed[0]).toMatchObject({ owner: { by: 'extension', extension: 'notes' } });
    expect(
      entries
        .filter(({ type }) => type === 'view_put')
        .map((entry) => 'owner' in entry && entry.owner),
    ).toEqual([
      { by: 'extension', extension: 'notes' },
      { by: 'extension', extension: 'other' },
    ]);
  });

  it('binds its own node’s entries, and refuses another extension’s (source_not_owned)', async () => {
    const { notes, other, notesNode } = await running();
    const node = notesNode();
    const entries: Authored = { type: 'log', id: 'l', source: { kind: 'node-entries', node } };
    const output: Authored = { type: 'log', id: 'l', source: { kind: 'node-output', node } };

    notes.ui().put({ key: 'mine', surface: 'panel', title: 'N', view: entries });

    expect(() =>
      other.ui().put({ key: 'theirs', surface: 'panel', title: 'O', view: entries }),
    ).toThrow(/source_not_owned/);
    // The output of any node of the conversation may be shown: the data is served to every reader.
    expect(() =>
      other.ui().put({ key: 'output', surface: 'panel', title: 'O', view: output }),
    ).not.toThrow();
    expect(nodeIdSchema.safeParse(node).success).toBe(true);
  });

  it('removes the extension’s views as owner-stopped when the run ends, and refuses calls after', async () => {
    const { harness, notes, other, stored } = await running();

    notes.ui().put({ key: 'board', surface: 'panel', title: 'N', view: board(1) });
    other.ui().put({ key: 'board', surface: 'panel', title: 'O', view: board(2) });
    harness.sessions.end({ id: harness.mainSession.id, state: 'completed' });
    await Promise.resolve();

    const removed = (await stored())
      .map((entry) => viewsChannelEntrySchema.parse(entry))
      .filter(({ type }) => type === 'view_removed');

    expect(removed.map((entry) => 'reason' in entry && entry.reason)).toEqual([
      'owner-stopped',
      'owner-stopped',
    ]);
    expect(() =>
      notes.ui().put({ key: 'late', surface: 'panel', title: 'N', view: board(1) }),
    ).toThrow(/deactivated/);
  });
});

describe('a backend that keeps no channels', () => {
  it('refuses context.ui with no-sink, as emit refuses without a sink', async () => {
    const notes = extensionNamed('notes');

    await open({ extensions: [notes.extension] });

    expect(() =>
      notes.ui().put({ key: 'board', surface: 'panel', title: 'N', view: board(1) }),
    ).toThrow(/no-sink/);
  });
});
