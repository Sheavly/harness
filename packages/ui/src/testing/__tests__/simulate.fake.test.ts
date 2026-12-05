import { describe, expect, it } from 'vitest';
import { CHOICE_VALUES_KEY } from '@sheavly/protocol/view/view.constants';
import { actionInvocationSchema } from '@sheavly/protocol/view/view.validator';
import { ui } from '../../builders/builders.utils.js';
import { InvalidViewError, SimulationError } from '../../simulation/simulation.errors.js';
import type { SimulationErrorCode } from '../../simulation/simulation.types.js';
import { simulate } from '../simulate.fake.js';

const options = [
  { value: 'a', label: 'A' },
  { value: 'b', label: 'B' },
  { value: 'c', label: 'C' },
];
const profileFields = [
  { kind: 'text', name: 'name', label: 'Name', required: true, minLength: 2 },
  { kind: 'number', name: 'age', label: 'Age', min: 18, integer: true },
  { kind: 'toggle', name: 'news', label: 'News' },
  { kind: 'multiselect', name: 'tags', label: 'Tags', options, maxItems: 2 },
  { kind: 'select', name: 'level', label: 'Level', options, default: 'b' },
] as const;

const view = ui.stack(
  ui.button({
    id: 'rerun',
    label: 'Rerun',
    action: { name: 'rerun-failed', payload: { scope: 'failed' } },
  }),
  ui.log({ lines: [{ text: '\u001b[31mraw\u001b[0m' }] }),
  ui.section(
    { title: 'S', actions: [ui.button({ id: 'sec-btn', label: 'Go', action: 'section-go' })] },
    ui.text({ id: 'caption', content: 'hello' }),
  ),
  ui.table({
    columns: [{ key: 'n', label: 'N' }],
    rows: [
      {
        id: 'row-1',
        cells: { n: 'x' },
        actions: [
          ui.button({ id: 'row-btn', label: 'Open', action: { name: 'open-row', payload: 7 } }),
        ],
      },
    ],
  }),
  ui.form({
    id: 'profile',
    fields: [...profileFields],
    submit: { label: 'Save', action: { name: 'save', payload: { draft: true } } },
  }),
  ui.choice({ id: 'one', options, action: 'pick-one' }),
  ui.choice({ id: 'some', options, multiple: { min: 1, max: 2 }, action: 'pick-some' }),
  ui.confirm({
    id: 'gate-button',
    title: 'Delete?',
    message: 'Sure?',
    confirmLabel: 'Delete',
    tone: 'danger',
    child: ui.button({ id: 'delete', label: 'Delete', action: 'delete', style: 'danger' }),
  }),
  ui.confirm({
    id: 'gate-form',
    title: 'Rename?',
    message: 'Sure?',
    confirmLabel: 'Rename',
    tone: 'warning',
    child: ui.form({
      id: 'rename',
      fields: [{ kind: 'text', name: 'title', label: 'Title', required: true }],
      submit: { label: 'Rename', action: 'rename' },
    }),
  }),
  ui.confirm({
    id: 'gate-choice',
    title: 'Pick?',
    message: 'Sure?',
    confirmLabel: 'Pick',
    tone: 'warning',
    child: ui.choice({ id: 'which', options, action: 'which' }),
  }),
);

const run = () => simulate({ root: view, key: 'run' });

function codeOf(action: () => unknown): SimulationErrorCode | undefined {
  try {
    action();
  } catch (caughtError) {
    if (caughtError instanceof SimulationError) return caughtError.code;

    throw caughtError;
  }

  return undefined;
}

function messageOf(action: () => unknown): string {
  try {
    action();
  } catch (caughtError) {
    return caughtError instanceof Error ? caughtError.message : '';
  }

  return '';
}

describe('simulate: click', () => {
  it('returns the exact invocation of a button: the view key, its id and the action’s payload', () => {
    expect(run().click('rerun')).toEqual({
      view: 'run',
      component: 'rerun',
      payload: { scope: 'failed' },
    });
  });

  it('sends no payload for an action without one', () => {
    expect(run().click('sec-btn')).toEqual({ view: 'run', component: 'sec-btn' });
  });

  it('reaches buttons in a section’s actions and in a table row’s actions', () => {
    expect(run().click('sec-btn').component).toBe('sec-btn');
    expect(run().click('row-btn')).toEqual({ view: 'run', component: 'row-btn', payload: 7 });
  });

  it('works on a view with raw log lines, which it normalises first', () => {
    expect(run().click('rerun').view).toBe('run');
  });

  it('returns what the protocol’s ActionInvocation schema parses to itself', () => {
    const simulation = run();

    for (const invocation of [simulation.click('rerun'), simulation.click('sec-btn')]) {
      expect(actionInvocationSchema.parse(invocation)).toEqual(invocation);
    }
  });
});

describe('simulate: a form', () => {
  it('submits the values filled so far with the defaults of the other fields', () => {
    const simulation = run();

    simulation.fill('profile', 'name', 'Jo');
    simulation.fill('profile', 'age', 30);
    simulation.fill('profile', 'tags', ['a']);

    expect(simulation.submit('profile')).toEqual({
      view: 'run',
      component: 'profile',
      payload: { draft: true },
      values: { name: 'Jo', age: 30, news: false, tags: ['a'], level: 'b' },
    });
  });

  it('keeps what was filled between submits, and a later fill wins', () => {
    const simulation = run();

    simulation.fill('profile', 'name', 'Jo');
    simulation.fill('profile', 'name', 'Joan');

    expect(simulation.submit('profile').values).toMatchObject({ name: 'Joan' });
    expect(simulation.submit('profile').values).toMatchObject({ name: 'Joan' });
  });

  it('keeps one simulation apart from another', () => {
    const first = run();
    const second = run();

    first.fill('profile', 'name', 'Jo');

    expect(codeOf(() => second.submit('profile'))).toBe('invalid_values');
  });

  it('refuses locally what a UI would not send, with the field and the fixed message', () => {
    const simulation = run();

    expect(messageOf(() => simulation.submit('profile'))).toContain('name: required');

    simulation.fill('profile', 'name', 'J');
    simulation.fill('profile', 'age', 12);

    const message = messageOf(() => simulation.submit('profile'));

    expect(message).toContain('name: at least 2 characters');
    expect(message).toContain('age: at least 18');
    expect(message).not.toContain('"J"');
  });

  it('refuses a value of the wrong kind and a value that is not JSON', () => {
    const simulation = run();

    simulation.fill('profile', 'name', 'Jo');
    simulation.fill('profile', 'age', 'old');

    expect(messageOf(() => simulation.submit('profile'))).toContain('age: must be a number');

    simulation.fill('profile', 'age', 20);
    simulation.fill('profile', 'name', () => 'Jo');

    expect(codeOf(() => simulation.submit('profile'))).toBe('invalid_values');
  });

  it('refuses a field the form does not have', () => {
    expect(codeOf(() => run().fill('profile', 'nope', 1))).toBe('unknown_field');
  });
});

describe('simulate: a choice', () => {
  it('sends the chosen values under the key the helpers name', () => {
    expect(run().choose('one', ['b'])).toEqual({
      view: 'run',
      component: 'one',
      values: { [CHOICE_VALUES_KEY]: ['b'] },
    });
    expect(run().choose('some', ['a', 'c']).values).toEqual({ selected: ['a', 'c'] });
  });

  it.each([
    ['none from a single choice', 'one', []],
    ['two from a single choice', 'one', ['a', 'b']],
    ['a value that is no option', 'one', ['z']],
    ['an option twice', 'some', ['a', 'a']],
    ['fewer than the minimum', 'some', []],
    ['more than the maximum', 'some', ['a', 'b', 'c']],
  ])('refuses %s', (_name, id, values) => {
    expect(codeOf(() => run().choose(id, values))).toBe('invalid_values');
  });
});

describe('simulate: a confirm gates its child', () => {
  it('sends a button child’s action when the confirm is pressed, as the child', () => {
    expect(run().confirm('gate-button')).toEqual({ view: 'run', component: 'delete' });
  });

  it('refuses to click the child without the confirm, and says which confirm to press', () => {
    const message = messageOf(() => run().click('delete'));

    expect(codeOf(() => run().click('delete'))).toBe('confirm_required');
    expect(message).toContain('confirm("gate-button")');
  });

  it('sends a form child with the values filled so far, and refuses its submit without the confirm', () => {
    const simulation = run();

    simulation.fill('rename', 'title', 'New');

    expect(codeOf(() => simulation.submit('rename'))).toBe('confirm_required');
    expect(simulation.confirm('gate-form')).toEqual({
      view: 'run',
      component: 'rename',
      values: { title: 'New' },
    });
  });

  it('refuses a form child whose values a UI would not send', () => {
    expect(codeOf(() => run().confirm('gate-form'))).toBe('invalid_values');
  });

  it('sends a choice child with the values given to the confirm', () => {
    expect(run().confirm('gate-choice', ['c'])).toEqual({
      view: 'run',
      component: 'which',
      values: { selected: ['c'] },
    });
    expect(codeOf(() => run().choose('which', ['c']))).toBe('confirm_required');
    expect(codeOf(() => run().confirm('gate-choice'))).toBe('invalid_values');
    expect(codeOf(() => run().confirm('gate-choice', ['z']))).toBe('invalid_values');
  });

  it('refuses values for a confirm whose child is not a choice', () => {
    expect(codeOf(() => run().confirm('gate-button', ['a']))).toBe('invalid_values');
    expect(codeOf(() => run().confirm('gate-form', ['a']))).toBe('invalid_values');
  });
});

describe('simulate: what a user cannot do', () => {
  it('refuses an id the view does not have', () => {
    expect(codeOf(() => run().click('nope'))).toBe('unknown_component');
    expect(codeOf(() => run().submit('nope'))).toBe('unknown_component');
  });

  it('refuses a component that is not interactive, and the id of a table row', () => {
    expect(codeOf(() => run().click('caption'))).toBe('not_interactive');
    expect(codeOf(() => run().click('row-1'))).toBe('unknown_component');
  });

  it('refuses the wrong interaction for a component, naming the right one', () => {
    expect(codeOf(() => run().click('profile'))).toBe('wrong_kind');
    expect(messageOf(() => run().click('profile'))).toContain('submit');
    expect(codeOf(() => run().submit('rerun'))).toBe('wrong_kind');
    expect(codeOf(() => run().choose('rerun', ['a']))).toBe('wrong_kind');
    expect(codeOf(() => run().confirm('rerun'))).toBe('wrong_kind');
    expect(codeOf(() => run().fill('rerun', 'x', 1))).toBe('wrong_kind');
  });

  it('refuses a view the host would refuse, with its issues', () => {
    let caught: unknown;

    try {
      simulate({ root: ui.stack(ui.divider({ id: 'a' }), ui.divider({ id: 'a' })), key: 'run' });
    } catch (caughtError) {
      caught = caughtError;
    }

    expect(caught).toBeInstanceOf(InvalidViewError);
    expect((caught as InvalidViewError).issues).toEqual([
      { path: 'root.children.1', code: 'duplicate_id' },
    ]);
  });

  it('refuses a view key that is not one', () => {
    expect(codeOf(() => simulate({ root: view, key: 'Not A Key' }).click('rerun'))).toBe(
      'invalid_values',
    );
  });
});
