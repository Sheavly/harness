import { describe, expectTypeOf, it } from 'vitest';
import type { CoreComponentType, ViewComponentOf } from '@sheavly/protocol/view/view.types';
import type { Catalogue, ExtendedComponentType } from '../catalogue.types.js';
import type { defineCatalogue } from '../catalogue.utils.js';

/** The core components a catalogue could leave out and still be a `Catalogue`. */
type OmittableCore = {
  [T in CoreComponentType]: Omit<Catalogue<string>, T> extends Catalogue<string> ? T : never;
}[CoreComponentType];

describe('the Catalogue type', () => {
  it('has a key for every core component and every extended one, and no other', () => {
    expectTypeOf<keyof Catalogue<string>>().toEqualTypeOf<
      CoreComponentType | ExtendedComponentType
    >();
  });

  it('requires every core component: a catalogue that omits any one does not compile', () => {
    expectTypeOf<OmittableCore>().toBeNever();
    expectTypeOf<Omit<Catalogue<string>, 'stack'>>().not.toExtend<Catalogue<string>>();
    expectTypeOf<Omit<Catalogue<string>, 'confirm'>>().not.toExtend<Catalogue<string>>();
  });

  it('does not require an extended component', () => {
    expectTypeOf<Omit<Catalogue<string>, ExtendedComponentType>>().toExtend<Catalogue<string>>();
  });

  it('refuses an incomplete catalogue at the call that defines one', () => {
    type Defined = Parameters<typeof defineCatalogue<string>>[0];

    expectTypeOf<Omit<Catalogue<string>, 'table'>>().not.toExtend<Defined>();
    expectTypeOf<Catalogue<string>>().toExtend<Defined>();
  });

  it('gives each renderer its own component type and the output type it draws', () => {
    expectTypeOf<Parameters<Catalogue<string>['button']>[0]['component']>().toEqualTypeOf<
      ViewComponentOf<'button'>
    >();
    expectTypeOf<Parameters<Catalogue<string>['table']>[0]['component']>().toEqualTypeOf<
      ViewComponentOf<'table'>
    >();
    expectTypeOf<ReturnType<Catalogue<number>['text']>>().toEqualTypeOf<number>();
    expectTypeOf<ReturnType<Parameters<Catalogue<number>['stack']>[0]['children']>>().toEqualTypeOf<
      number[]
    >();
  });
});
