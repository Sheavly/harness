import { createElement, Fragment, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import type { ComponentId } from '@sheavly/protocol/view/view.types';
import { componentIdSchema } from '@sheavly/protocol/view/view.validator';
import type { ViewOwner } from '@sheavly/protocol/views/views.types';
import { defineCatalogue } from '@sheavly/ui-runtime/catalogue/catalogue.utils';
import { createUiRuntime } from '@sheavly/ui-runtime/runtime/runtime.helper';
import type { ResolvedView } from '@sheavly/ui-runtime/runtime/runtime.types';
import { fakeActionPort } from '@sheavly/ui-runtime/testing/action-port.fake';
import { heldCalls } from '@sheavly/ui-runtime/testing/held-calls.fake';
import { action, form, stack } from '@sheavly/ui-runtime/testing/interaction-build.fake';
import { choiceOf, sortableTable } from '@sheavly/ui-runtime/testing/interaction-views.fake';
import { putEntry } from '@sheavly/ui-runtime/testing/view-entries.fake';
import { fakeViewFeed } from '@sheavly/ui-runtime/testing/view-feed.fake';
import { MissingUiRuntimeProviderError } from '../../provider/provider.errors.js';
import { UiRuntimeProvider } from '../../provider/provider.helper.js';
import { Surface } from '../../surface/surface.helper.js';
import { ViewFrame } from '../../surface/view-frame.helper.js';
import { minimalReactCatalogue } from '../../testing/minimal-react-catalogue.fake.js';
import { plainFrame } from '../../testing/plain-frame.fake.js';
import { inAct, inActAsync, mountElement } from '../../testing/react-render.fake.js';
import { startSession } from '../../testing/session.fake.js';
import { MissingViewRefError } from '../../view-ref/view-ref.errors.js';
import { useViewRef } from '../../view-ref/view-ref.helper.js';
import { useLocal } from '../local.helper.js';
import type { LocalHandle } from '../local.types.js';

const MAIN = { owner: { by: 'extension', extension: 'build' }, key: 'main' } as const;

/** Every stateful component draws what the runtime holds for it; each render's handle is kept by view and id. */
function mountLocals(params: { strict?: boolean; held?: ReturnType<typeof heldCalls> } = {}) {
  const fake = fakeActionPort(params.held ? { answer: params.held.answer } : {});
  const handles = new Map<string, LocalHandle[]>();

  function Probe(props: { id: ComponentId }): ReactNode {
    const { key } = useViewRef('Probe');
    const handle = useLocal({ id: props.id });
    const name = `${key}/${props.id}`;

    handles.set(name, [...(handles.get(name) ?? []), handle]);

    return `${name}=${JSON.stringify(handle.local)};`;
  }

  const base = minimalReactCatalogue();
  const probed = (drawn: { component: { id?: ComponentId | undefined } }) =>
    drawn.component.id === undefined ? null : createElement(Probe, { id: drawn.component.id });
  const catalogue = defineCatalogue<ReactNode>({
    ...base,
    form: probed,
    choice: probed,
    table: probed,
    section: (drawn) => createElement(Fragment, null, probed(drawn), base.section(drawn)),
  });
  const session = startSession({
    catalogue,
    children: createElement(Surface, { name: 'transcript' }),
    actions: fake.port,
    ...(params.strict && { strict: true }),
  });
  const latest = (id: string, key = 'main'): LocalHandle => {
    const handle = handles.get(`${key}/${id}`)?.at(-1);

    if (!handle) throw new Error(`no render of ${key}/${id}`);

    return handle;
  };
  const rendersOf = (id: string, key = 'main') => handles.get(`${key}/${id}`)?.length ?? 0;

  return { latest, rendersOf, ...session };
}

const profile = (defaults: { title: string; note: string }) =>
  form(
    'profile',
    [
      { name: 'title', label: 'Title', kind: 'text', default: defaults.title },
      { name: 'note', label: 'Note', kind: 'text', default: defaults.note },
    ],
    action('save'),
  );
const putProfile = (defaults: { title: string; note: string }, rev = 1) =>
  putEntry({ root: stack(profile(defaults)), rev, position: rev });

describe('useLocal for a form', () => {
  it('draws the values the view says, and what the user typed over them, with the edited field named', async () => {
    const { latest, emit } = mountLocals();

    emit(putProfile({ title: 'a', note: 'n' }));

    expect(latest('profile').local).toEqual({
      kind: 'form',
      values: { title: 'a', note: 'n' },
      dirty: [],
    });

    await inActAsync(() => {
      expect(latest('profile').fill({ field: 'title', value: 'mine' })).toEqual({ ok: true });

      return Promise.resolve();
    });

    expect(latest('profile').local).toEqual({
      kind: 'form',
      values: { title: 'mine', note: 'n' },
      dirty: ['title'],
    });
  });

  it('keeps an edited field when a put changes its default, and shows the new default elsewhere', async () => {
    const { latest, text, emit } = mountLocals();

    emit(putProfile({ title: 'a', note: 'a' }));
    await inActAsync(() => {
      latest('profile').fill({ field: 'title', value: 'mine' });

      return Promise.resolve();
    });
    emit(putProfile({ title: 'b', note: 'b' }, 2));

    expect(latest('profile').local).toEqual({
      kind: 'form',
      values: { title: 'mine', note: 'b' },
      dirty: ['title'],
    });
    expect(text()).toContain('"title":"mine"');
    expect(text()).toContain('"note":"b"');
  });

  it('shows what the view says again after a reset', async () => {
    const { latest, emit } = mountLocals();

    emit(putProfile({ title: 'a', note: 'n' }));
    await inActAsync(() => {
      latest('profile').fill({ field: 'title', value: 'mine' });

      return Promise.resolve();
    });
    await inActAsync(() => {
      expect(latest('profile').reset()).toEqual({ ok: true });

      return Promise.resolve();
    });

    expect(latest('profile').local).toMatchObject({ values: { title: 'a' }, dirty: [] });
  });

  it('answers a refusal for a field the form does not have, and a writer of another kind', () => {
    const { latest, emit } = mountLocals();

    emit(putProfile({ title: 'a', note: 'n' }));

    expect(latest('profile').fill({ field: 'nope', value: 'x' })).toEqual({
      ok: false,
      reason: 'unknown_field',
    });
    expect(latest('profile').setOpen(true)).toEqual({ ok: false, reason: 'wrong_kind' });
    expect(latest('profile').local).toMatchObject({ dirty: [] });
  });

  it('does not edit a form whose action is in flight', async () => {
    const held = heldCalls();
    const { latest, runtime, emit } = mountLocals({ held });

    emit(putProfile({ title: 'a', note: 'n' }));
    await inActAsync(async () => {
      void runtime.actions().dispatch({ view: MAIN, id: componentIdSchema.parse('profile') });
      await Promise.resolve();
    });

    expect(latest('profile').fill({ field: 'title', value: 'late' })).toEqual({
      ok: false,
      reason: 'pending',
    });
    expect(latest('profile').local).toMatchObject({ dirty: [] });
  });

  it('writes only to the view it is drawn in, when another view has a component of the same id', async () => {
    const { latest, emit } = mountLocals();

    emit(putEntry({ key: 'main', root: stack(profile({ title: 'a', note: 'n' })) }));
    emit(
      putEntry({
        key: 'other',
        order: 20,
        position: 2,
        root: stack(profile({ title: 'a', note: 'n' })),
      }),
    );
    await inActAsync(() => {
      latest('profile', 'main').fill({ field: 'title', value: 'mine' });

      return Promise.resolve();
    });

    expect(latest('profile', 'main').local).toMatchObject({ dirty: ['title'] });
    expect(latest('profile', 'other').local).toMatchObject({ dirty: [] });

    await inActAsync(() => {
      latest('profile', 'other').fill({ field: 'note', value: 'theirs' });

      return Promise.resolve();
    });

    expect(latest('profile', 'other').local).toMatchObject({ dirty: ['note'] });
    expect(latest('profile', 'main').local).toMatchObject({ dirty: ['title'] });
  });
});

describe('useLocal for a choice, a section and a table', () => {
  const root = stack(
    choiceOf({ id: 'pick' }),
    { type: 'section', id: 'sec', title: 'S', collapsible: 'closed', children: [] },
    sortableTable(),
  );

  it('holds what was picked, whether a section is open and how a table is sorted', async () => {
    const { latest, emit } = mountLocals();

    emit(putEntry({ root }));

    expect(latest('pick').local).toEqual({ kind: 'choice', selected: undefined });
    expect(latest('sec').local).toEqual({ kind: 'section', open: false });
    expect(latest('tbl').local).toEqual({ kind: 'table', sort: undefined });

    await inActAsync(() => {
      expect(latest('pick').select(['b'])).toEqual({ ok: true });
      expect(latest('sec').setOpen(true)).toEqual({ ok: true });
      expect(latest('tbl').sortBy('name')).toEqual({ ok: true });

      return Promise.resolve();
    });

    expect(latest('pick').local).toEqual({ kind: 'choice', selected: ['b'] });
    expect(latest('sec').local).toEqual({ kind: 'section', open: true });
    expect(latest('tbl').local).toEqual({ kind: 'table', sort: { by: 'name', dir: 'asc' } });
  });

  it('refuses more picks than the choice has options, and a sort by a column that does not sort', () => {
    const { latest, emit } = mountLocals();

    emit(putEntry({ root }));

    expect(latest('pick').select(['a', 'b', 'c', 'd', 'e'])).toEqual({
      ok: false,
      reason: 'invalid_value',
    });
    expect(latest('pick').local).toEqual({ kind: 'choice', selected: undefined });
    expect(latest('tbl').sortBy('size')).toMatchObject({ ok: false });
  });
});

describe('the handle useLocal returns', () => {
  it('keeps its writers, and itself while the state is the same, so a put that changes nothing leaves it', async () => {
    const { latest, emit } = mountLocals();

    emit(putProfile({ title: 'a', note: 'n' }));

    const first = latest('profile');

    emit(putProfile({ title: 'a', note: 'n' }, 2));

    expect(latest('profile')).toBe(first);

    await inActAsync(() => {
      first.fill({ field: 'title', value: 'mine' });

      return Promise.resolve();
    });

    const after = latest('profile');

    expect(after).not.toBe(first);
    expect(after.local).not.toBe(first.local);
    expect(after.fill).toBe(first.fill);
    expect(after.select).toBe(first.select);
    expect(after.setOpen).toBe(first.setOpen);
    expect(after.sortBy).toBe(first.sortBy);
    expect(after.reset).toBe(first.reset);
  });

  it('re-renders only the component whose state changed', async () => {
    const { latest, rendersOf, emit } = mountLocals();

    emit(putEntry({ root: stack(choiceOf({ id: 'one' }), choiceOf({ id: 'two' })) }));

    const before = rendersOf('two');

    await inActAsync(() => {
      latest('one').select(['a']);

      return Promise.resolve();
    });

    expect(rendersOf('one')).toBeGreaterThan(1);
    expect(rendersOf('two')).toBe(before);
  });
});

describe('useLocal when a frame is given another view', () => {
  const viewOf = (owner: ViewOwner): ResolvedView => ({
    owner,
    key: 'main',
    surface: 'transcript',
    declaredSurface: 'transcript',
    rev: 1,
    placedAt: 1,
    root: { type: 'divider' },
  });
  const build = { by: 'extension', extension: 'build' } as const;
  const notes = { by: 'extension', extension: 'notes' } as const;

  it('binds new writers when the owner changes under the same key, and keeps them while they are the same', () => {
    const seen: LocalHandle[] = [];

    function Probe(): null {
      seen.push(useLocal({ id: componentIdSchema.parse('go') }));

      return null;
    }

    const catalogue = defineCatalogue<ReactNode>({
      ...minimalReactCatalogue(),
      divider: () => createElement(Probe),
    });
    const runtime = createUiRuntime({
      feed: fakeViewFeed().feed,
      capabilities: { components: [], surfaces: [] },
    });
    const frameOf = (view: ResolvedView) =>
      createElement(
        UiRuntimeProvider,
        { runtime, catalogue, frame: plainFrame() },
        createElement(ViewFrame, { view }),
      );
    const renderer = mountElement(frameOf(viewOf(build)));
    const first = seen.at(-1);

    inAct(() => {
      renderer.update(frameOf(viewOf({ ...build })));
    });

    expect(seen.at(-1)?.fill).toBe(first?.fill);

    inAct(() => {
      renderer.update(frameOf(viewOf(notes)));
    });

    const second = seen.at(-1);

    expect(second?.fill).not.toBe(first?.fill);
    expect(second?.reset).not.toBe(first?.reset);

    inAct(() => {
      renderer.update(frameOf(viewOf({ ...notes })));
    });

    expect(seen.at(-1)?.fill).toBe(second?.fill);
  });
});

describe('useLocal and the runtime’s subscriptions', () => {
  it('holds one subscription while a component is drawn and none after, in StrictMode’s double mount too', () => {
    const { emit, active, unmount } = mountLocals({ strict: true });

    emit(putEntry({ root: { type: 'text', content: 'plain' } }));

    const without = active();

    emit(putProfile({ title: 'a', note: 'n' }, 2));

    expect(active()).toBe(without + 1);

    unmount();

    expect(active()).toBe(0);
  });

  it('edits once in StrictMode, and says what it holds in every render', async () => {
    const { latest, text, emit } = mountLocals({ strict: true });

    emit(putProfile({ title: 'a', note: 'n' }));
    await inActAsync(() => {
      latest('profile').fill({ field: 'title', value: 'mine' });

      return Promise.resolve();
    });

    expect(text()).toContain('"title":"mine"');
    expect(latest('profile').local).toMatchObject({ dirty: ['title'] });
  });
});

describe('useLocal outside its place', () => {
  function Probe(): null {
    useLocal({ id: componentIdSchema.parse('go') });

    return null;
  }

  it('throws an error that names it outside a UiRuntimeProvider', () => {
    expect(() => mountElement(createElement(Probe))).toThrow(MissingUiRuntimeProviderError);
  });

  it('throws an error that names it outside a ViewFrame', () => {
    const mount = () =>
      startSession({ catalogue: minimalReactCatalogue(), children: createElement(Probe) });

    expect(mount).toThrow(MissingViewRefError);
    expect(mount).toThrow('useLocal must be used inside a ViewFrame');
  });
});
