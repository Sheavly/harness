import { createElement, Fragment, type ReactNode } from 'react';
import type { Catalogue } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import { defineCatalogue } from '@sheavly/ui-runtime/catalogue/catalogue.utils';
import type { ResolvedView } from '@sheavly/ui-runtime/runtime/runtime.types';

/** The label a component is counted and drawn by: a text's own string, else its type. */
function labelOf(component: ResolvedView['root']): string {
  return component.type === 'text' && typeof component.content === 'string'
    ? component.content
    : component.type;
}

/**
 * A catalogue of real function components that draw their label and their children, and count
 * each time React calls one: `renders()` lists the labels in call order, `reset()` clears it.
 * What a render-count test reads to see which components React re-ran.
 */
export function countingCatalogue(): {
  catalogue: Catalogue<ReactNode>;
  renders: () => string[];
  reset: () => void;
} {
  let calls: string[] = [];

  function Counted(props: { label: string; children?: ReactNode }): ReactNode {
    calls.push(props.label);

    return createElement(Fragment, null, props.label, props.children);
  }

  const draw = (params: {
    component: ResolvedView['root'];
    children: () => ReactNode[];
  }): ReactNode =>
    createElement(Counted, { label: labelOf(params.component) }, ...params.children());

  const catalogue = defineCatalogue<ReactNode>({
    stack: draw,
    section: draw,
    divider: draw,
    text: draw,
    code: draw,
    list: draw,
    table: draw,
    kv: draw,
    progress: draw,
    link: draw,
    image: draw,
    log: draw,
    button: draw,
    form: draw,
    choice: draw,
    confirm: draw,
  });

  return {
    catalogue,
    renders: () => [...calls],
    reset: () => {
      calls = [];
    },
  };
}
