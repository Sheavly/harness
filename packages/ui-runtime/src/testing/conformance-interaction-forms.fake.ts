import type { Fixture } from '../conformance/conformance.types.js';
import {
  action,
  button,
  click,
  fill,
  form,
  interactionFixture,
  options,
  reaches,
  stack,
  submit,
} from './interaction-build.fake.js';

/** The fixtures of a form: typing, submitting, the local checks and a 400 that names fields. */
export function formInteractionFixtures(): Fixture[] {
  const signup = form(
    'signup',
    [{ name: 'name', label: 'Name', kind: 'text', required: true, maxLength: 5 }],
    action('save'),
  );
  const profile = form(
    'profile',
    [
      { name: 'title', label: 'Title', kind: 'text', default: 'draft' },
      { name: 'count', label: 'Count', kind: 'number' },
    ],
    action('save'),
  );
  const sendsProfile = (values: object) =>
    reaches({ action: 'save', component: 'profile', more: { values } });

  return [
    interactionFixture({
      name: 'interaction/fill-and-submit',
      covers: ['form', 'interaction/fill', 'interaction/submit'],
      root: stack(profile),
      steps: [
        { do: fill('profile', 'title', 'hello'), expect: {} },
        { do: fill('profile', 'count', 3), expect: {} },
        { do: submit('profile'), expect: { sent: sendsProfile({ title: 'hello', count: 3 }) } },
      ],
      text: ['Title', 'Count'],
    }),
    interactionFixture({
      name: 'interaction/invalid-values-are-not-sent',
      covers: ['form', 'interaction/validation'],
      root: stack(signup),
      steps: [
        { do: submit('signup'), expect: { blocked: 'invalid', fieldErrors: { name: 'required' } } },
        { do: fill('signup', 'name', 'far too long'), expect: {} },
        {
          do: submit('signup'),
          expect: { blocked: 'invalid', fieldErrors: { name: 'at most 5 characters' } },
        },
        { do: fill('signup', 'name', 'ok'), expect: {} },
        {
          do: submit('signup'),
          expect: {
            sent: reaches({
              action: 'save',
              component: 'signup',
              more: { values: { name: 'ok' } },
            }),
          },
        },
      ],
      text: ['Name'],
    }),
    interactionFixture({
      name: 'interaction/a-400-names-the-fields',
      covers: ['form', 'interaction/errors'],
      root: stack(profile),
      steps: [
        {
          do: submit('profile'),
          answer: { status: 400, message: 'values.title: Invalid input; values.ghost: no' },
          expect: {
            sent: sendsProfile({ title: 'draft' }),
            fieldErrors: { title: 'invalid input' },
          },
        },
      ],
      text: ['Title'],
    }),
  ];
}

/** The fixtures of a choice and of a confirm: the selection sent, and nothing sent unconfirmed. */
export function choiceInteractionFixtures(): Fixture[] {
  const sentWith = (component: string, selected: string[]) =>
    reaches({ action: 'save', component, more: { values: { selected } } });
  const choose = (component: string, values: string[]) =>
    ({ do: 'choose', component, values }) as const;

  return [
    interactionFixture({
      name: 'interaction/choose',
      covers: ['choice', 'interaction/choose'],
      root: stack(
        { type: 'choice', id: 'toppings', options, multiple: { max: 2 }, action: action('save') },
        { type: 'choice', id: 'size', options, action: action('save') },
      ),
      steps: [
        { do: choose('toppings', ['a', 'b']), expect: { sent: sentWith('toppings', ['a', 'b']) } },
        {
          do: choose('toppings', ['a', 'b', 'c']),
          expect: { blocked: 'invalid', error: 'select at most 2' },
        },
        { do: choose('size', ['c']), expect: { sent: sentWith('size', ['c']) } },
        { do: choose('size', []), expect: { blocked: 'invalid', error: 'select at least 1' } },
      ],
      text: ['A', 'B'],
    }),
    interactionFixture({
      name: 'interaction/confirm-blocks-until-confirmed',
      covers: ['confirm', 'interaction/confirm'],
      root: stack({
        type: 'confirm',
        id: 'ask',
        title: 'Sure?',
        message: 'It cannot be undone',
        confirmLabel: 'Yes',
        tone: 'danger',
        child: { ...button('delete', action('remove', { id: 7 })), style: 'danger' },
      }),
      steps: [
        { do: click('delete'), expect: { blocked: 'confirm_required' } },
        { do: click('ask'), expect: { blocked: 'confirm_required' } },
        {
          do: { do: 'confirm', component: 'ask' },
          expect: {
            sent: reaches({ action: 'remove', component: 'delete', more: { payload: { id: 7 } } }),
          },
        },
        { do: click('delete'), expect: { blocked: 'confirm_required' } },
      ],
      text: ['Sure?'],
    }),
  ];
}
