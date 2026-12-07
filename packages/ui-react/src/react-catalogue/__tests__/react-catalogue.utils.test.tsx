import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { CORE_COMPONENT_TYPES } from '@sheavly/protocol/view/component.constants';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import { capabilitiesOf } from '@sheavly/ui-runtime/catalogue/catalogue.utils';
import { coreSamples } from '@sheavly/ui-runtime/testing/core-samples.fake';
import { putEntry } from '@sheavly/ui-runtime/testing/view-entries.fake';
import { Surface } from '../../surface/surface.helper.js';
import { inAct } from '../../testing/react-render.fake.js';
import { startSession } from '../../testing/session.fake.js';
import type { ReactCatalogueComponents, ReactCatalogueProps } from '../react-catalogue.types.js';
import { defineReactCatalogue } from '../react-catalogue.utils.js';

/** Draws its type, then its children: enough to see what reached a component. */
function Plain(props: ReactCatalogueProps<ViewComponent>) {
  return (
    <>
      {props.component.type}
      {props.children}
    </>
  );
}

function allPlain(): ReactCatalogueComponents {
  return {
    stack: Plain,
    section: Plain,
    divider: Plain,
    text: Plain,
    code: Plain,
    list: Plain,
    table: Plain,
    kv: Plain,
    progress: Plain,
    link: Plain,
    image: Plain,
    log: Plain,
    button: Plain,
    form: Plain,
    choice: Plain,
    confirm: Plain,
  };
}

const text = (id: string, content: string) => ({ type: 'text', id, content });

/**
 * Draws `root` as the one view of a transcript, with `components` as the catalogue, in a frame
 * that draws nothing of its own: these tests are about the components, not the attribution.
 */
function draw(params: { components: ReactCatalogueComponents; root: unknown }) {
  const session = startSession({
    catalogue: defineReactCatalogue(params.components),
    children: <Surface name="transcript" />,
    frame: ({ children }) => children,
  });

  session.emit(putEntry({ root: params.root }));

  return session;
}

describe('defineReactCatalogue', () => {
  it('draws every core component with the React component supplied for it', () => {
    const { text: drawn } = draw({
      components: allPlain(),
      root: { type: 'stack', id: 's', children: [text('a', 'x'), { type: 'divider', id: 'd' }] },
    });

    expect(drawn()).toBe('stack\ntext\ndivider');
  });

  it('gives a component its wire component, its rendered children and the render context', () => {
    const seen: ReactCatalogueProps<ViewComponent>[] = [];

    draw({
      components: {
        ...allPlain(),
        stack(props) {
          seen.push(props);

          return props.children;
        },
      },
      root: { type: 'stack', id: 's', children: [text('a', 'x')] },
    });

    const [stack] = seen;

    expect(stack?.component).toMatchObject({ type: 'stack', id: 's' });
    expect(stack?.context.widthClass).toBe('medium');
    expect(stack?.context.render(stack.component)).toBeDefined();
  });

  it('gives a leaf no children', () => {
    const seen: ReactCatalogueProps<ViewComponent>[] = [];

    draw({
      components: {
        ...allPlain(),
        text(props) {
          seen.push(props);

          return null;
        },
      },
      root: text('a', 'x'),
    });

    expect(seen[0]?.children).toBeUndefined();
  });

  it('draws each as a real component: it may keep state of its own and re-render for it', () => {
    let bump: () => void = () => undefined;

    function Counter() {
      const [count, setCount] = useState(0);

      bump = () => {
        setCount((value) => value + 1);
      };

      return <>{`count ${String(count)}`}</>;
    }

    const { text: drawn } = draw({
      components: { ...allPlain(), text: Counter },
      root: text('a', 'x'),
    });

    expect(drawn()).toBe('count 0');

    inAct(bump);

    expect(drawn()).toBe('count 1');
  });

  it('lets a component draw what it holds apart from its children with context.render', () => {
    const { text: drawn } = draw({
      components: {
        ...allPlain(),
        confirm: (props) => <>{props.context.render(props.component.child)}</>,
      },
      root: coreSamples().confirm,
    });

    expect(drawn()).toBe('button');
  });

  it('announces only the extended components it has, derived from its keys', () => {
    const core = defineReactCatalogue(allPlain());
    const withChart = defineReactCatalogue({ ...allPlain(), chart: () => null });

    expect(capabilitiesOf({ catalogue: core }).components).toEqual([]);
    expect(capabilitiesOf({ catalogue: withChart }).components).toEqual(['chart']);
  });

  it('freezes the catalogue', () => {
    expect(Object.isFrozen(defineReactCatalogue(allPlain()))).toBe(true);
  });

  describe('for a caller the compiler does not check', () => {
    const untyped = (components: object): ReactCatalogueComponents =>
      // A JavaScript caller's map: the one place a test builds what the type refuses.
      components as ReactCatalogueComponents;

    it.each(CORE_COMPONENT_TYPES)('refuses a map without %s, naming it', (type) => {
      const { [type]: _omitted, ...rest } = allPlain();

      expect(() => defineReactCatalogue(untyped(rest))).toThrow(new RegExp(`missing: .*${type}`));
    });

    it('does not count a component it only inherits', () => {
      const inherited = Object.create(allPlain()) as object;

      expect(() => defineReactCatalogue(untyped(inherited))).toThrow(TypeError);
    });

    it('refuses an extended key that is not a function', () => {
      expect(() => defineReactCatalogue(untyped({ ...allPlain(), chart: 'chart' }))).toThrow(
        'chart',
      );
    });
  });
});
