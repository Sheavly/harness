import type { WidthClass } from '../catalogue/catalogue.types.js';
import type { Fixture } from '../conformance/conformance.types.js';
import { putFixture } from './conformance-build.fake.js';
import { coreSamples } from './core-samples.fake.js';

function tableAt(params: { widthClass: WidthClass; hidden: boolean }): Fixture {
  const { widthClass, hidden } = params;
  const always = ['Name', 'readme.md', 'main.ts'];
  const priorityThree = ['Size', '2 KB', '9 KB'];

  return putFixture({
    name: hidden
      ? `width/${widthClass}-hides-priority-3-columns`
      : `width/${widthClass}-shows-every-column`,
    covers: ['table', `width/${widthClass}`],
    widthClass,
    root: coreSamples().table,
    expect: hidden
      ? { text: always, absent: priorityThree }
      : { text: [...always, ...priorityThree] },
  });
}

/** The width classes: a table hides its least important columns when narrow, and only then (spec §8.5). */
export function widthFixtures(): Fixture[] {
  return [
    tableAt({ widthClass: 'narrow', hidden: true }),
    tableAt({ widthClass: 'medium', hidden: false }),
    tableAt({ widthClass: 'wide', hidden: false }),
  ];
}
