import type { ReactNode } from 'react';
import { describe, expectTypeOf, it } from 'vitest';
import type { CoreComponentType, ViewComponentOf } from '@sheavly/protocol/view/view.types';
import type {
  Catalogue,
  ExtendedComponentType,
} from '@sheavly/ui-runtime/catalogue/catalogue.types';
import type { ReactCatalogueComponents } from '../react-catalogue.types.js';
import type { defineReactCatalogue } from '../react-catalogue.utils.js';

/** The core components a map could leave out and still be a `ReactCatalogueComponents`. */
type OmittableCore = {
  [T in CoreComponentType]: Omit<ReactCatalogueComponents, T> extends ReactCatalogueComponents
    ? T
    : never;
}[CoreComponentType];

describe('the React catalogue type', () => {
  it('has a key for every core component and every extended one, and no other', () => {
    expectTypeOf<keyof ReactCatalogueComponents>().toEqualTypeOf<
      CoreComponentType | ExtendedComponentType
    >();
  });

  it('requires every core component: a map that omits any one does not compile', () => {
    expectTypeOf<OmittableCore>().toBeNever();
    expectTypeOf<
      Omit<ReactCatalogueComponents, 'stack'>
    >().not.toExtend<ReactCatalogueComponents>();
    expectTypeOf<
      Omit<ReactCatalogueComponents, 'confirm'>
    >().not.toExtend<ReactCatalogueComponents>();
  });

  it('does not require an extended component', () => {
    expectTypeOf<
      Omit<ReactCatalogueComponents, ExtendedComponentType>
    >().toExtend<ReactCatalogueComponents>();
  });

  it('refuses an incomplete map at the call that defines the catalogue', () => {
    type Defined = Parameters<typeof defineReactCatalogue>[0];

    expectTypeOf<Omit<ReactCatalogueComponents, 'table'>>().not.toExtend<Defined>();
    expectTypeOf<ReactCatalogueComponents>().toExtend<Defined>();
  });

  it('builds the catalogue a runtime draws with: a Catalogue of React nodes', () => {
    expectTypeOf<ReturnType<typeof defineReactCatalogue>>().toEqualTypeOf<Catalogue<ReactNode>>();
  });

  it('gives each component the type of its own wire component', () => {
    expectTypeOf<Parameters<ReactCatalogueComponents['button']>[0]['component']>().toEqualTypeOf<
      ViewComponentOf<'button'>
    >();
    expectTypeOf<Parameters<ReactCatalogueComponents['table']>[0]['component']>().toEqualTypeOf<
      ViewComponentOf<'table'>
    >();
    expectTypeOf<ReturnType<ReactCatalogueComponents['text']>>().toEqualTypeOf<ReactNode>();
  });
});
