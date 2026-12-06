/**
 * A conversation reopened from storage holds no view of an extension: the extension's state went
 * with the process that held it (here, a crash: nothing deactivated it), so its stored views are
 * removed as `owner-stopped` before the extensions activate, whether or not it is installed again.
 */
import { describe, expect, it } from 'vitest';
import { defineExtension } from '@sheavly/extension/extension/extension.utils';
import type { ExtensionUi } from '@sheavly/extension/ui/ui.types';
import { viewsChannelEntrySchema } from '@sheavly/protocol/views/views-channel.validator';
import { useBackendRuns } from '../../testing/backend-run.fake.js';
import { manifestOf } from '../../testing/manifest.fake.js';
import { openWithViews } from '../../testing/views-run.fake.js';

const open = useBackendRuns();

/** An extension called `name` that may put `<name>.board` on a panel, holding its `context.ui`. */
function extensionNamed(name: string) {
  const held: { ui?: ExtensionUi } = {};
  const extension = defineExtension({
    manifest: manifestOf({
      name,
      ui: { views: [`${name}.board`], surfaces: ['panel'] },
    }),
    activate: ({ ui: context }) => {
      held.ui = context;

      return {};
    },
  });

  return {
    extension,
    ui: () => {
      if (!held.ui) throw new Error(`${name} has not activated`);

      return held.ui;
    },
  };
}

/** A view of text `content`: a panel needs a title. */
const view = (content: string) => ({ type: 'text', id: 'body', content }) as const;

/** The conversation of `notes` and `other` after a crash: both put a view, nothing deactivated them. */
async function crashed() {
  const notes = extensionNamed('notes');
  const other = extensionNamed('other');
  const { storedViews, store } = await openWithViews({
    open,
    extensions: [notes.extension, other.extension],
  });

  notes.ui().put({ key: 'board', surface: 'panel', title: 'N', view: view('old') });
  other.ui().put({ key: 'board', surface: 'panel', title: 'O', view: view('old') });
  await storedViews();

  return store;
}

/** The type and, for a removal, the reason and owner of each stored entry. */
function shapeOf(entries: readonly unknown[]) {
  return entries.map((entry) => {
    const parsed = viewsChannelEntrySchema.parse(entry);

    return parsed.type === 'view_removed'
      ? `${parsed.type} ${parsed.reason} ${JSON.stringify(parsed.owner)}`
      : parsed.type;
  });
}

describe('a reopened conversation’s stored views of extensions', () => {
  it('are removed as owner-stopped when no extension is installed any more', async () => {
    const store = await crashed();
    const { harness, storedViews } = await openWithViews({ open, extensions: [], store });
    const entries = await storedViews();

    expect(shapeOf(entries)).toEqual([
      'opened',
      'view_put',
      'view_put',
      'view_removed owner-stopped {"by":"extension","extension":"notes"}',
      'view_removed owner-stopped {"by":"extension","extension":"other"}',
    ]);
    expect((await harness.viewsChannel?.snapshot())?.views).toEqual([]);
  });

  it('are removed before an extension that is installed again puts its view again', async () => {
    const store = await crashed();
    const notes = extensionNamed('notes');
    const { harness, storedViews } = await openWithViews({
      open,
      extensions: [notes.extension],
      store,
    });

    notes.ui().put({ key: 'board', surface: 'panel', title: 'N', view: view('new') });

    const entries = await storedViews();
    const { views } = (await harness.viewsChannel?.snapshot()) ?? { views: [] };

    expect(shapeOf(entries)).toEqual([
      'opened',
      'view_put',
      'view_put',
      'view_removed owner-stopped {"by":"extension","extension":"notes"}',
      'view_removed owner-stopped {"by":"extension","extension":"other"}',
      'view_put',
    ]);
    expect(views).toHaveLength(1);
    expect(views[0]).toMatchObject({
      owner: { by: 'extension', extension: 'notes' },
      key: 'board',
      title: 'N',
      root: { content: 'new' },
    });
  });

  it('leave a new conversation as it is: nothing is stored, so nothing is removed', async () => {
    const notes = extensionNamed('notes');
    const { storedViews } = await openWithViews({ open, extensions: [notes.extension] });

    expect(shapeOf(await storedViews())).toEqual(['opened']);
  });
});
