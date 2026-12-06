/**
 * A third party that shows a view: its own `sheavly.json` with a `ui` section and TypeScript in a
 * throwaway directory, importing only package specifiers (`@sheavly/ui`'s builders, `context.ui`).
 * It is type-checked under the repo's compiler options and run through a real `ExtensionHost` over
 * a real views registry, and what it wrote is read back from the channel as the protocol's own
 * entries. The failing cases are the point: a kind or a surface its manifest does not declare is
 * refused with its code, and nothing is written.
 */
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { viewsChannelEntrySchema } from '@sheavly/protocol/views/views-channel.validator';
import { viewsWorld, parsedViewEntriesOf } from '@sheavly/runtime/testing/views-world.fake';
import { describe, expect, it } from 'vitest';
import { importSpecifiers, typeCheckOutside } from '../../testing/outside-typecheck.fake.js';
import { VIEW_FIXTURE_SOURCE } from '../../testing/outside-fixture.constants.js';
import {
  loadOutsideExtension,
  useOutsideWorkspaces,
} from '../../testing/outside-workspace.fake.js';
import { ExtensionHost } from '../extension-host.service.js';

const signal = new AbortController().signal;
const ALLOWED_SPECIFIER = /^(@sheavly\/(extension|core|protocol|ui)\/|zod$)/;
const KIND = 'outside-notes.board';
const toolContext = { callId: callIdSchema.parse('call-1'), description: 'show' };

const openWorkspace = useOutsideWorkspaces();

/** A workspace whose manifest declares `ui`, activated over a views registry, and its tool. */
async function shown(params: { ui: Record<string, unknown> }) {
  const workspace = await openWorkspace({
    grants: [],
    source: VIEW_FIXTURE_SOURCE,
    manifest: { tools: ['show_board'], ui: params.ui },
  });
  const extension = await loadOutsideExtension(workspace.entry);
  const world = viewsWorld();
  const host = new ExtensionHost({
    extensions: [extension],
    views: { registry: world.registry, ownsNode: () => false },
  });
  const result = await host.activate({ signal });
  const tool = result.contributions.tools.find(({ name }) => name === 'show_board');
  const show = async (kind: string) => {
    const answer: unknown = await tool?.execute({ input: { kind }, signal, context: toolContext });

    return String(answer);
  };

  return { workspace, result, host, world, show };
}

const declared = { views: [KIND], surfaces: ['panel'] };

describe('a third party that shows a view, from public exports only', () => {
  it('type-checks under the repo compiler options, every import resolved through an exports map', async () => {
    const { workspace } = await shown({ ui: declared });

    expect(typeCheckOutside(workspace)).toEqual([]);
  });

  it('imports only package specifiers the packages expose, `@sheavly/ui` among them', async () => {
    const { workspace } = await shown({ ui: declared });
    const specifiers = importSpecifiers(workspace.source);

    expect(specifiers).toContain('@sheavly/ui/builders/builders.utils');

    for (const specifier of specifiers) {
      expect(specifier, specifier).toMatch(ALLOWED_SPECIFIER);
      expect(specifier, specifier).not.toContain('/src/');
    }
  });

  it('puts, patches and closes a view, and the channel holds wire shapes only', async () => {
    const { world, show, result } = await shown({ ui: declared });

    expect(result.failed).toEqual([]);
    expect(await show(KIND)).toBe('shown');

    const entries = await parsedViewEntriesOf(world);

    expect(entries.map(({ type }) => type)).toEqual([
      'opened',
      'view_put',
      'view_patch',
      'view_removed',
    ]);
    expect(entries.every((entry) => viewsChannelEntrySchema.safeParse(entry).success)).toBe(true);
    expect(entries[1]).toMatchObject({
      owner: { by: 'extension', extension: 'outside-notes' },
      key: 'board',
      kind: KIND,
      surface: 'panel',
    });
    expect(JSON.stringify(entries)).not.toContain('\u001b');
  });

  it('is refused for a view kind its manifest does not declare, and nothing is written', async () => {
    const { world, show } = await shown({
      ui: { views: ['outside-notes.other'], surfaces: ['panel'] },
    });

    expect(await show(KIND)).toBe('undeclared: undeclared_view_kind');
    expect((await parsedViewEntriesOf(world)).map(({ type }) => type)).toEqual(['opened']);
  });

  it('is refused for a surface its manifest does not declare', async () => {
    const { world, show } = await shown({ ui: { views: [KIND], surfaces: ['status'] } });

    expect(await show(KIND)).toBe('undeclared: undeclared_surface');
    expect((await parsedViewEntriesOf(world)).map(({ type }) => type)).toEqual(['opened']);
  });

  it('is refused for everything when its manifest declares no ui at all', async () => {
    const { world, show } = await shown({ ui: {} });

    expect(await show(KIND)).toBe('undeclared: undeclared_view_kind,undeclared_surface');
    expect((await parsedViewEntriesOf(world)).map(({ type }) => type)).toEqual(['opened']);
  });

  it('is refused with deactivated, and writes nothing, once the host stops it', async () => {
    const { world, show, host } = await shown({ ui: declared });

    await host.deactivate();

    expect(await show(KIND)).toBe('deactivated: ');
    expect((await parsedViewEntriesOf(world)).map(({ type }) => type)).toEqual(['opened']);
  });
});
