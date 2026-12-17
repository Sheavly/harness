// @vitest-environment jsdom
import { createElement, Fragment, type ReactNode } from 'react';
import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { useAction } from '@sheavly/ui-react/action/action.helper';
import { useLocal } from '@sheavly/ui-react/local/local.helper';
import type { ReactCatalogueProps } from '@sheavly/ui-react/react-catalogue/react-catalogue.types';
import { defineCatalogue } from '@sheavly/ui-runtime/catalogue/catalogue.utils';
import type { Fixture, Mounted } from '@sheavly/ui-runtime/conformance/conformance.types';
import { interactionFixtures } from '@sheavly/ui-runtime/testing/conformance-interaction.fake';
import { interactionConformanceResults } from '@sheavly/ui-runtime/testing/conformance-interaction-run.fake';
import {
  action,
  interactionFixture,
  options,
  stack,
} from '@sheavly/ui-runtime/testing/interaction-build.fake';
import { Choice } from '../../catalogue/choice.component.js';
import { mountDomWith } from '../dom-mount.fake.js';
import { probeCatalogue } from '../probe-catalogue.fake.js';
import { rendered } from '../probe-render.fake.js';
import { tokenOf } from '../probe-token.fake.js';

type Broken = {
  kind: 'radio' | 'checkbox';
  ignores: 'send' | 'options' | 'nothing';
  /** Each click an option got, in order. */
  clicks?: string[];
};

/** A choice that draws `kind` controls and ignores its Send button or the clicks on its options, or nothing. */
function brokenChoice({ kind, ignores, clicks = [] }: Broken) {
  return function BrokenChoice(props: ReactCatalogueProps<ViewComponentOf<'choice'>>): ReactNode {
    const { component } = props;
    const { dispatch } = useAction({ id: component.id });
    const { local, select } = useLocal({ id: component.id });
    const picked = (local.kind === 'choice' ? local.selected : undefined) ?? [];
    // As the real choice: radios for one pick, checkboxes when the view lets several be picked.
    const type = component.multiple === undefined ? kind : 'checkbox';

    return createElement(
      'div',
      { 'data-component': component.id },
      ...component.options.map(({ value, label }) => {
        const id = tokenOf([component.id, 'option', value]);

        return createElement(
          Fragment,
          { key: value },
          createElement('input', {
            'data-option': value,
            onClick: () => clicks.push(value),
            checked: picked.includes(value),
            name: tokenOf([component.id, 'group']),
            id,
            type,
            onChange: () => {
              if (ignores === 'options') return;

              if (type === 'radio') return void select([value]);

              select(
                picked.includes(value) ? picked.filter((one) => one !== value) : [...picked, value],
              );
            },
          }),
          createElement('label', { htmlFor: id }, label),
        );
      }),
      createElement(
        'button',
        {
          type: 'button',
          onClick: () => {
            if (ignores !== 'send') void dispatch();
          },
        },
        'Send',
      ),
    );
  };
}

const mountWith = (choice: unknown, strict = false) =>
  mountDomWith({
    catalogue: defineCatalogue<ReactNode>({
      ...probeCatalogue(),
      choice: rendered(choice as never),
    }),
    strict,
  });
const choose = interactionFixtures().filter(({ name }) => name === 'interaction/choose');
const failing = async (mount: (fixture: Fixture) => Mounted) =>
  (await interactionConformanceResults({ mount, fixtures: choose }))
    .filter(({ problems }) => problems.length > 0)
    .map(({ name }) => name);
const sizeChoice = stack({ type: 'choice', id: 'size', options, action: action('save') });
const groupFixture = () =>
  interactionFixture({ name: 'x/group', covers: [], root: sizeChoice, steps: [] });

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

describe('the mount clears a radio group through the runtime, and the real Send says what is wrong', () => {
  it('passes interaction/choose for the real choice, which draws radios, also in StrictMode', async () => {
    for (const strict of [false, true]) {
      expect(await failing(mountWith(Choice, strict))).toEqual([]);
    }
  });

  it('empties the group, then reaches the runtime’s refusal through the real Send click', async () => {
    mounted = mountWith(Choice)(groupFixture());

    const sent = await mounted.interact?.({
      step: { do: 'choose', component: 'size', values: ['c'] },
    });
    const cleared = await mounted.interact?.({
      step: { do: 'choose', component: 'size', values: [] },
    });

    expect(sent?.refused).toBeUndefined();
    expect(mounted.sent?.()).toHaveLength(1);
    expect(screen.getAllByRole<HTMLInputElement>('radio').some(({ checked }) => checked)).toBe(
      false,
    );
    expect(cleared).toEqual({ refused: 'invalid', error: 'select at least 1', fieldErrors: {} });
    expect(mounted.sent?.()).toHaveLength(1);
  });
});

describe('the stand-in is for a radio group asked for nothing, and for nothing else', () => {
  it('fails by fixture name when the Send of a radio group does nothing: the stand-in presses the real one', async () => {
    expect(await failing(mountWith(brokenChoice({ kind: 'radio', ignores: 'send' })))).toEqual([
      'interaction/choose',
    ]);
  });

  it('fails by fixture name when a checkbox group ignores the choose gesture, at its Send or at its options', async () => {
    for (const ignores of ['send', 'options'] as const) {
      expect(await failing(mountWith(brokenChoice({ kind: 'checkbox', ignores })))).toEqual([
        'interaction/choose',
      ]);
    }
  });

  it('fails by fixture name when radios ignore a click that picks something: a selection with something in it is clicked', async () => {
    expect(await failing(mountWith(brokenChoice({ kind: 'radio', ignores: 'options' })))).toEqual([
      'interaction/choose',
    ]);
  });

  it('keeps the catalogue that draws checkboxes for a single choice passing, as the probe does', async () => {
    expect(await failing(mountDomWith({ catalogue: probeCatalogue() }))).toEqual([]);
  });

  it('clicks a radio to pick it, as a user does, and moves the pick by clicking another', async () => {
    mounted = mountWith(Choice)(groupFixture());

    await mounted.interact?.({ step: { do: 'choose', component: 'size', values: ['a'] } });
    await mounted.interact?.({ step: { do: 'choose', component: 'size', values: ['b'] } });

    const picks = (mounted.sent?.() ?? []).map((call) =>
      call.by === 'extension' ? call.body.values : undefined,
    );

    expect(picks).toEqual([{ selected: ['a'] }, { selected: ['b'] }]);
  });

  it('clears a pick the runtime kept because the extension refused it, then lets the real Send refuse an empty one', async () => {
    mounted = mountWith(Choice)(groupFixture());

    const failed = await mounted.interact?.({
      step: { do: 'choose', component: 'size', values: ['c'] },
      answer: { status: 500 },
    });

    expect(failed?.error).toBe('action failed');
    expect(screen.getByLabelText<HTMLInputElement>('C').checked).toBe(true);

    const emptied = await mounted.interact?.({
      step: { do: 'choose', component: 'size', values: [] },
    });

    expect(screen.getAllByRole<HTMLInputElement>('radio').some(({ checked }) => checked)).toBe(
      false,
    );
    expect(emptied).toEqual({ refused: 'invalid', error: 'select at least 1', fieldErrors: {} });
  });

  it.each([
    ['radio', ['c']],
    ['checkbox', ['c', 'c']],
  ] as const)(
    'puts a kept pick of a %s group down by %j clicks: a checkbox is clicked, a radio is cleared through the runtime',
    async (kind, expected) => {
      const clicks: string[] = [];

      mounted = mountWith(brokenChoice({ kind, ignores: 'nothing', clicks }))(groupFixture());

      await mounted.interact?.({
        step: { do: 'choose', component: 'size', values: ['c'] },
        answer: { status: 500 },
      });

      const emptied = await mounted.interact?.({
        step: { do: 'choose', component: 'size', values: [] },
      });

      expect(clicks).toEqual(expected);
      expect(emptied?.refused).toBe('invalid');
    },
  );

  it('still throws for what no gesture can do: two radios of one group picked at once', async () => {
    mounted = mountWith(Choice)(groupFixture());

    await expect(
      mounted.interact?.({ step: { do: 'choose', component: 'size', values: ['a', 'b'] } }),
    ).rejects.toThrow('a radio group cannot hold that selection by a gesture');
  });
});
