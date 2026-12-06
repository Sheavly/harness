import { describe, expect, it } from 'vitest';
import {
  CORE_COMPONENT_TYPES,
  EXTENDED_COMPONENT_TYPES,
} from '@sheavly/protocol/view/component.constants';
import { recordingCatalogue } from '../../testing/recording-catalogue.fake.js';
import type { Catalogue } from '../catalogue.types.js';
import { capabilitiesOf, defineCatalogue } from '../catalogue.utils.js';

const drawsItsType = ({ component }: { component: { type: string } }) => component.type;

describe('defineCatalogue', () => {
  it('returns a frozen catalogue with every core component', () => {
    const { catalogue } = recordingCatalogue();

    expect(Object.isFrozen(catalogue)).toBe(true);
    expect(CORE_COMPONENT_TYPES.every((type) => typeof catalogue[type] === 'function')).toBe(true);
  });

  it.each(CORE_COMPONENT_TYPES)(
    'refuses a JavaScript caller that leaves out %s, naming it',
    (type) => {
      const { catalogue } = recordingCatalogue();
      const { [type]: left, ...incomplete } = catalogue;

      expect(left).toBeTypeOf('function');
      expect(() => defineCatalogue(incomplete as Catalogue<string>)).toThrow(
        new TypeError(`a catalogue renders every core component; missing: ${type}`),
      );
    },
  );
});

describe('defineCatalogue and inherited or odd renderers', () => {
  it('refuses a catalogue whose renderers are inherited, as missing, at definition time', () => {
    const { catalogue } = recordingCatalogue();
    const inherited = Object.create(catalogue) as Catalogue<string>;

    expect(() => defineCatalogue(inherited)).toThrow(TypeError);
    expect(() => defineCatalogue(inherited)).toThrow(
      /a catalogue renders every core component; missing: /,
    );
  });

  it('refuses an extended key that is inherited or not a function, naming the key only', () => {
    const { catalogue } = recordingCatalogue();
    const withChart = (chart: unknown) => ({ ...catalogue, chart }) as unknown as Catalogue<string>;
    const proto = Object.create({ row: drawsItsType }) as Record<string, unknown>;

    expect(() => defineCatalogue(withChart('SECRET'))).toThrow(
      new TypeError("a catalogue's renderer is an own function; not: chart"),
    );
    expect(() => defineCatalogue(Object.assign(proto, catalogue) as Catalogue<string>)).toThrow(
      new TypeError("a catalogue's renderer is an own function; not: row"),
    );
  });

  it('accepts an extended key left undefined', () => {
    const { catalogue } = recordingCatalogue();

    expect(() => defineCatalogue({ ...catalogue, chart: undefined } as never)).not.toThrow();
  });

  it('does not announce an inherited extended renderer', () => {
    const { catalogue } = recordingCatalogue();
    const inherited = Object.assign(Object.create({ row: drawsItsType }) as object, catalogue);

    expect(capabilitiesOf({ catalogue: inherited }).components).toEqual([]);
  });
});

describe('capabilitiesOf', () => {
  it('announces no extended component for a core-only catalogue', () => {
    expect(capabilitiesOf({ catalogue: recordingCatalogue().catalogue })).toEqual({
      components: [],
      surfaces: [],
    });
  });

  it('derives the extended components from the keys registered, in the protocol’s order', () => {
    const { catalogue } = recordingCatalogue();
    const extended = defineCatalogue<string>({
      ...catalogue,
      chart: drawsItsType,
      row: drawsItsType,
    });

    expect(capabilitiesOf({ catalogue: extended }).components).toEqual(
      EXTENDED_COMPONENT_TYPES.filter((type) => type === 'row' || type === 'chart'),
    );
    expect(capabilitiesOf({ catalogue: extended }).components).toEqual(['row', 'chart']);
  });

  it('does not count a key that holds no renderer', () => {
    const { catalogue } = recordingCatalogue();
    const claimed = { ...catalogue, row: undefined } as unknown as Catalogue<string>;

    expect(capabilitiesOf({ catalogue: claimed }).components).toEqual([]);
  });

  it('takes the surfaces from the UI, only the optional ones and in a fixed order', () => {
    const { catalogue } = recordingCatalogue();

    expect(
      capabilitiesOf({ catalogue, surfaces: ['notification', 'status', 'notification'] }).surfaces,
    ).toEqual(['status', 'notification']);
  });
});
