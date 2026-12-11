import { MAX_FIELD_TEXT_CHARS } from '@sheavly/protocol/view/field.constants';
import { componentIdSchema } from '@sheavly/protocol/view/view.validator';
import { describe, expect, it, vi } from 'vitest';
import {
  entryEvent,
  patchEntry,
  putEntry,
  removedEntry,
  snapshotEvent,
  snapshotView,
} from '../../testing/view-entries.fake.js';
import { startFakeRuntime } from '../../testing/view-feed.fake.js';
import type { LocalRef } from '../local.types.js';

const view = { owner: { by: 'extension', extension: 'build' }, key: 'main' } as const;
const at = (id: string): LocalRef => ({ view, id: componentIdSchema.parse(id) });
const save = { name: 'save' };
const options = (...values: string[]) => values.map((value) => ({ value, label: value }));

const title = (extras: object = {}) => ({
  name: 'title',
  label: 'Title',
  kind: 'text',
  default: 'a',
  ...extras,
});
const note = { name: 'note', label: 'Note', kind: 'text', default: 'n' };
const level = (defaultValue = 'a') => ({
  name: 'level',
  label: 'Level',
  kind: 'select',
  default: defaultValue,
  options: options('a', 'b', 'c'),
});
const tags = (...choices: string[]) => ({
  name: 'tags',
  label: 'Tags',
  kind: 'multiselect',
  options: options(...(choices.length > 0 ? choices : ['x', 'y', 'z'])),
});

function form(fields: object[]) {
  return {
    type: 'stack',
    id: 'root',
    children: [{ type: 'form', id: 'f', fields, submit: { label: 'Save', action: save } }],
  };
}

/** A runtime holding one view, with `put` to publish the next revision of it. */
function held(root: unknown) {
  const run = startFakeRuntime();
  let rev = 1;
  const put = (next: unknown) => {
    rev += 1;
    run.emit(entryEvent(putEntry({ rev, root: next })));
  };

  run.emit(entryEvent(putEntry({ rev, root })));

  return { ...run, put, local: run.runtime.local() };
}

function formValues(local: ReturnType<typeof held>['local']) {
  const snapshot = local.read(at('f'));

  return snapshot.kind === 'form' ? snapshot.values : undefined;
}

describe('local state of a form', () => {
  it('shows the defaults and no edit before the user types', () => {
    const { local } = held(form([title(), note, level(), tags()]));

    expect(local.read(at('f'))).toEqual({
      kind: 'form',
      values: { title: 'a', note: 'n', level: 'a', tags: [] },
      dirty: [],
    });
  });

  it('keeps an edited field when a put changes its default, and updates an untouched one', () => {
    const { local, put } = held(form([title(), note]));

    local.fill({ ...at('f'), field: 'title', value: 'mine' });
    put(form([title({ default: 'b' }), { ...note, default: 'n2' }]));

    expect(formValues(local)).toEqual({ title: 'mine', note: 'n2' });
    expect(local.read(at('f'))).toMatchObject({ dirty: ['title'] });
  });

  it('keeps a field dirty when it is set back to its default value', () => {
    const { local, put } = held(form([title()]));

    local.fill({ ...at('f'), field: 'title', value: 'x' });
    local.fill({ ...at('f'), field: 'title', value: 'a' });
    put(form([title({ default: 'z' })]));

    expect(formValues(local)).toEqual({ title: 'a' });
    expect(local.read(at('f'))).toMatchObject({ dirty: ['title'] });
  });

  it('survives a patch that keeps the component and a snapshot that holds the view', () => {
    const { local, emit } = held(form([title()]));

    local.fill({ ...at('f'), field: 'title', value: 'mine' });
    emit(
      entryEvent(
        patchEntry({ rev: 2, ops: [{ op: 'replace', id: 'root', with: form([title()]) }] }),
      ),
    );
    emit(
      snapshotEvent({
        views: [snapshotView({ rev: 3, root: form([title({ default: 'q' })]) })],
        position: 3,
      }),
    );

    expect(formValues(local)).toEqual({ title: 'mine' });
  });

  it('drops an edited field a patch removes, and the rest of the form keeps its edits', () => {
    const { local, put } = held(form([title(), note]));

    local.fill({ ...at('f'), field: 'title', value: 'mine' });
    local.fill({ ...at('f'), field: 'note', value: 'keep' });
    put(form([note]));

    expect(local.read(at('f'))).toMatchObject({ values: { note: 'keep' }, dirty: ['note'] });
    put(form([title(), note]));
    expect(formValues(local)).toEqual({ title: 'a', note: 'keep' });
  });

  it('drops an edit when the field changes kind', () => {
    const { local, put } = held(form([title()]));

    local.fill({ ...at('f'), field: 'title', value: 'mine' });
    put(form([{ name: 'title', label: 'Title', kind: 'number' }]));

    expect(local.read(at('f'))).toMatchObject({ values: {}, dirty: [] });
  });

  it('drops a select value that is no longer an option, and keeps the picks that still are', () => {
    const { local, put } = held(form([level(), tags()]));

    local.fill({ ...at('f'), field: 'level', value: 'c' });
    local.fill({ ...at('f'), field: 'tags', value: ['x', 'y'] });
    put(form([{ ...level(), options: options('a', 'b') }, tags('x', 'z')]));

    expect(formValues(local)).toEqual({ level: 'a', tags: ['x'] });
    put(form([level(), tags('z')]));
    expect(formValues(local)).toEqual({ level: 'a', tags: [] });
  });

  it('drops everything when the form is replaced by another component, and when the view goes', () => {
    const { local, put, emit } = held(form([title()]));

    local.fill({ ...at('f'), field: 'title', value: 'mine' });
    put({
      type: 'stack',
      id: 'root',
      children: [{ type: 'button', id: 'f', label: 'F', action: save }],
    });
    expect(local.read(at('f'))).toEqual({ kind: 'none' });
    put(form([title()]));
    expect(formValues(local)).toEqual({ title: 'a' });

    local.fill({ ...at('f'), field: 'title', value: 'again' });
    emit(entryEvent(removedEntry({ position: 5 })));
    expect(local.read(at('f'))).toEqual({ kind: 'none' });
  });

  it('starts clean when a removed view is put again under the same key', () => {
    const { local, emit } = held(form([title()]));

    local.fill({ ...at('f'), field: 'title', value: 'mine' });
    emit(entryEvent(removedEntry({ position: 5 })));
    emit(entryEvent(putEntry({ rev: 1, position: 6, root: form([title()]) })));

    expect(formValues(local)).toEqual({ title: 'a' });
    expect(local.read(at('f'))).toMatchObject({ dirty: [] });
  });

  it('forgets the edits on reset', () => {
    const { local } = held(form([title()]));

    local.fill({ ...at('f'), field: 'title', value: 'mine' });

    expect(local.reset(at('f'))).toEqual({ ok: true });
    expect(local.read(at('f'))).toMatchObject({ values: { title: 'a' }, dirty: [] });
  });
});

describe('what a UI reads and is told', () => {
  it('answers the same object until something it says changes', () => {
    const { local, put } = held(form([title()]));
    const first = local.read(at('f'));

    expect(local.read(at('f'))).toBe(first);
    put(form([title()]));
    expect(local.read(at('f'))).toBe(first);
    local.fill({ ...at('f'), field: 'title', value: 'x' });
    expect(local.read(at('f'))).not.toBe(first);
  });

  it('tells the component of the change, once, and not another component or view', () => {
    const { local, put, emit } = held({
      type: 'stack',
      id: 'root',
      children: [
        form([title()]).children[0],
        { type: 'section', id: 's', title: 'S', collapsible: 'open', children: [] },
      ],
    });
    const onForm = vi.fn();
    const onSection = vi.fn();
    const onOtherView = vi.fn();

    emit(entryEvent(putEntry({ key: 'other', rev: 1, order: 11, root: form([title()]) })));
    local.read(at('f'));
    local.read(at('s'));
    local.subscribe({ ...at('f'), listener: onForm });
    local.subscribe({ ...at('s'), listener: onSection });
    local.subscribe({ view: { ...view, key: 'other' }, id: at('f').id, listener: onOtherView });

    local.fill({ ...at('f'), field: 'title', value: 'x' });
    expect([onForm.mock.calls.length, onSection.mock.calls.length]).toEqual([1, 0]);

    put(form([title({ default: 'changed' })]));
    expect(onForm).toHaveBeenCalledTimes(1);
    expect(onOtherView).not.toHaveBeenCalled();
  });

  it('tells a component whose default changed under it, and one that went away', () => {
    const { local, put } = held(form([title()]));
    const listener = vi.fn();

    local.read(at('f'));
    local.subscribe({ ...at('f'), listener });
    put(form([title({ default: 'b' })]));
    expect(listener).toHaveBeenCalledTimes(1);
    put({ type: 'text', id: 'root', content: 'gone' });
    expect(listener).toHaveBeenCalledTimes(2);
    expect(local.read(at('f'))).toEqual({ kind: 'none' });
  });

  it('counts a throwing listener and still calls the others', () => {
    const { local, runtime } = held(form([title()]));
    const other = vi.fn();

    local.subscribe({
      ...at('f'),
      listener: () => {
        throw new Error('listener');
      },
    });
    local.subscribe({ ...at('f'), listener: other });
    local.fill({ ...at('f'), field: 'title', value: 'x' });

    expect(other).toHaveBeenCalledTimes(1);
    expect(runtime.diagnostics().listenerErrors).toBe(1);
  });

  it('does not tell a listener after unsubscribe or after the runtime closed', () => {
    const { local, runtime } = held(form([title()]));
    const listener = vi.fn();
    const stop = local.subscribe({ ...at('f'), listener });

    stop();
    local.fill({ ...at('f'), field: 'title', value: 'x' });
    expect(listener).not.toHaveBeenCalled();

    local.fill({ ...at('f'), field: 'title', value: 'kept until close' });
    runtime.close();
    expect(local.read(at('f'))).toMatchObject({ dirty: [] });
    local.subscribe({ ...at('f'), listener });
    local.fill({ ...at('f'), field: 'title', value: 'after close' });
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('refusals and bounds', () => {
  it.each([
    [
      'a component that is not there',
      { id: 'nope', field: 'title', value: 'x' },
      'unknown_component',
    ],
    ['a field the form has not', { id: 'f', field: 'missing', value: 'x' }, 'unknown_field'],
    ['an object as a value', { id: 'f', field: 'title', value: { a: 1 } }, 'invalid_value'],
    ['a number for a text', { id: 'f', field: 'title', value: 7 }, 'invalid_value'],
    ['a form that is not one', { id: 'b', field: 'title', value: 'x' }, 'wrong_kind'],
  ])('refuses a fill of %s and changes nothing', (_, { id, field, value }, reason) => {
    const { local } = held({
      type: 'stack',
      id: 'root',
      children: [
        form([title()]).children[0],
        { type: 'button', id: 'b', label: 'B', action: save },
      ],
    });
    const before = local.read(at('f'));

    expect(local.fill({ ...at(id), field, value })).toEqual({ ok: false, reason });
    expect(local.read(at('f'))).toBe(before);
  });

  it('refuses a reset of a component that holds no local state', () => {
    const { local } = held({
      type: 'stack',
      id: 'root',
      children: [{ type: 'button', id: 'b', label: 'B', action: save }],
    });

    expect(local.reset(at('b'))).toEqual({ ok: false, reason: 'not_local' });
    expect(local.reset(at('nope'))).toEqual({ ok: false, reason: 'unknown_component' });
  });

  it('holds at most one character past what a text field takes', () => {
    const { local } = held(form([title()]));

    local.fill({ ...at('f'), field: 'title', value: 'x'.repeat(MAX_FIELD_TEXT_CHARS * 5) });

    expect(String(formValues(local)?.title)).toHaveLength(MAX_FIELD_TEXT_CHARS + 1);
  });

  it('holds nothing for a view the runtime does not hold', () => {
    const { local } = held(form([title()]));
    const stranger = { view: { ...view, key: 'nobody' }, id: at('f').id };

    expect(local.fill({ ...stranger, field: 'title', value: 'x' })).toEqual({
      ok: false,
      reason: 'unknown_component',
    });
  });
});

describe('local state of a choice, a section and a table', () => {
  const sorted = (extras: object = {}) => ({
    type: 'table',
    id: 'tbl',
    columns: [
      { key: 'name', label: 'Name', sortable: true },
      { key: 'size', label: 'Size' },
    ],
    rows: [],
    ...extras,
  });
  const root = (table: object) => ({
    type: 'stack',
    id: 'root',
    children: [
      {
        type: 'choice',
        id: 'pick',
        options: options('a', 'b', 'c'),
        multiple: {},
        action: save,
      },
      { type: 'section', id: 'sec', title: 'S', collapsible: 'closed', children: [] },
      { type: 'section', id: 'plain', title: 'P', children: [] },
      table,
    ],
  });

  it('keeps what was picked, drops a pick that is no longer an option, and an empty pick stays', () => {
    const { local, put } = held(root(sorted()));

    expect(local.read(at('pick'))).toEqual({ kind: 'choice', selected: undefined });
    local.select({ ...at('pick'), values: ['a', 'b'] });
    expect(local.read(at('pick'))).toEqual({ kind: 'choice', selected: ['a', 'b'] });

    const smaller = root(sorted());

    (smaller.children[0] as { options: unknown }).options = options('b', 'c');
    put(smaller);
    expect(local.read(at('pick'))).toEqual({ kind: 'choice', selected: ['b'] });

    local.select({ ...at('pick'), values: [] });
    put(smaller);
    expect(local.read(at('pick'))).toEqual({ kind: 'choice', selected: [] });
    const numbers: unknown[] = [7];

    expect(local.select({ ...at('pick'), values: numbers as string[] })).toMatchObject({
      ok: false,
    });
  });

  it('opens and closes a collapsible section only', () => {
    const { local } = held(root(sorted()));

    expect(local.read(at('sec'))).toEqual({ kind: 'section', open: false });
    expect(local.setOpen({ ...at('sec'), open: true })).toEqual({ ok: true });
    expect(local.read(at('sec'))).toEqual({ kind: 'section', open: true });
    expect(local.read(at('plain'))).toEqual({ kind: 'none' });
    expect(local.setOpen({ ...at('plain'), open: true })).toEqual({
      ok: false,
      reason: 'wrong_kind',
    });
  });

  it('sorts a table here by a sortable column, again by the same one reverses, and drops a sort whose column is gone', () => {
    const { local, put } = held(root(sorted()));

    expect(local.sortBy({ ...at('tbl'), by: 'name' })).toEqual({ ok: true });
    expect(local.read(at('tbl'))).toEqual({ kind: 'table', sort: { by: 'name', dir: 'asc' } });
    local.sortBy({ ...at('tbl'), by: 'name' });
    expect(local.read(at('tbl'))).toEqual({ kind: 'table', sort: { by: 'name', dir: 'desc' } });
    expect(local.sortBy({ ...at('tbl'), by: 'size' })).toEqual({
      ok: false,
      reason: 'unknown_field',
    });

    put(root(sorted({ columns: [{ key: 'size', label: 'Size', sortable: true }] })));
    expect(local.read(at('tbl'))).toEqual({ kind: 'table', sort: undefined });
  });

  it('does not sort here a table that sorts through its sortAction', () => {
    const { local } = held(root(sorted({ paging: { sortAction: save } })));

    expect(local.sortBy({ ...at('tbl'), by: 'name' })).toEqual({ ok: false, reason: 'not_local' });
  });
});
