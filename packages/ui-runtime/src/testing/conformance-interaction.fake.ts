import type { Fixture, InteractionStep } from '../conformance/conformance.types.js';
import {
  choiceInteractionFixtures,
  formInteractionFixtures,
} from './conformance-interaction-forms.fake.js';
import { ownerInteractionFixtures } from './conformance-interaction-owners.fake.js';
import { mediaInteractionFixtures } from './conformance-media.fake.js';
import {
  action,
  button,
  click,
  interactionFixture,
  reaches,
  stack,
} from './interaction-build.fake.js';

/** The step that sends the button `go` and has the extension answer with `status`, which shows `shows`. */
function failsWith(params: { status: number; shows: string }): InteractionStep {
  const { status, shows } = params;

  return {
    do: click('go'),
    answer: { status, message: 'secret' },
    expect: { sent: reaches({ action: 'save', component: 'go' }), error: shows },
  };
}

function tableAndErrorFixtures(): Fixture[] {
  const sorted = (name: string, values?: object) =>
    reaches({
      action: name,
      component: 'files',
      ...(values && { more: values }),
    });

  return [
    interactionFixture({
      name: 'interaction/paging-and-sort',
      covers: ['table', 'interaction/page', 'interaction/sort'],
      root: stack({
        type: 'table',
        id: 'files',
        columns: [
          { key: 'name', label: 'Name', sortable: true },
          { key: 'size', label: 'Size' },
        ],
        rows: [{ id: 'r1', cells: { name: 'a.txt', size: '1 KB' } }],
        paging: {
          next: action('more', { cursor: 'c2' }),
          prev: action('less'),
          sortAction: action('sort-files'),
        },
      }),
      steps: [
        {
          do: { do: 'page', component: 'files', direction: 'next' },
          expect: { sent: sorted('more', { payload: { cursor: 'c2' } }) },
        },
        {
          do: { do: 'page', component: 'files', direction: 'prev' },
          expect: { sent: sorted('less') },
        },
        {
          do: { do: 'sort', component: 'files', key: 'name' },
          expect: { sent: sorted('sort-files', { values: { by: 'name', dir: 'asc' } }) },
        },
      ],
      text: ['a.txt'],
    }),
    interactionFixture({
      name: 'interaction/failures-show-the-fixed-messages',
      covers: ['button', 'interaction/errors'],
      root: stack(button('go', action('save'))),
      steps: [
        failsWith({ status: 404, shows: 'action not available' }),
        failsWith({ status: 500, shows: 'action failed' }),
        failsWith({ status: 400, shows: 'invalid input' }),
        { do: click('go'), expect: { sent: reaches({ action: 'save', component: 'go' }) } },
      ],
      text: ['go'],
    }),
  ];
}

/**
 * The interaction fixtures: what a UI sends when a user acts on a component of a view, as the exact
 * call that reaches its action port. A button sends its action; a form is checked locally and sends
 * the values it was given; a choice, a confirm, paging and sort each send what the spec says; a
 * failure shows only the fixed messages; and the extension an action reaches is the one that owns
 * the view, never one a view says. They are not in `conformanceFixtures()`: a UI that takes
 * gestures opts in with `runInteractionConformance`. The invocation of a sort (`values: { by, dir }`)
 * and of paging (the reference's payload alone, naming the table) is a choice the spec does not
 * make, recorded here.
 */
export function interactionFixtures(): Fixture[] {
  return [
    interactionFixture({
      name: 'interaction/click-sends-the-action',
      covers: ['button', 'interaction/click'],
      root: stack(button('save-button', action('save', { keep: 1 }))),
      steps: [
        {
          do: click('save-button'),
          expect: {
            sent: reaches({
              action: 'save',
              component: 'save-button',
              more: { payload: { keep: 1 } },
            }),
          },
        },
      ],
      text: ['save-button'],
    }),
    ...formInteractionFixtures(),
    ...choiceInteractionFixtures(),
    ...tableAndErrorFixtures(),
    ...ownerInteractionFixtures(),
    ...mediaInteractionFixtures(),
  ];
}
