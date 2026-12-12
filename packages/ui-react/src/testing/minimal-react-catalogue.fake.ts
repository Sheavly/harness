import { Children, createElement, Fragment, type ReactNode } from 'react';
import { viewText } from '@sheavly/protocol/view/view-text.utils';
import type { ViewComponent, ViewComponentOf } from '@sheavly/protocol/view/view.types';
import type { Catalogue } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import type { BoundLog } from '@sheavly/ui-runtime/live/live.types';
import { withLiveLogs } from '@sheavly/ui-runtime/text/text-live.utils';
import { useLive } from '../live/live.helper.js';
import type { ReactCatalogueProps } from '../react-catalogue/react-catalogue.types.js';
import { defineReactCatalogue } from '../react-catalogue/react-catalogue.utils.js';
import { withGestures } from './gesture-handles.fake.js';

/**
 * The canonical text of a component with no children of its own to draw: a leaf, and a
 * component (a table, a `kv`) that draws the components it holds through the protocol's text.
 * A real UI draws each component with its own host elements; this one draws the text, which
 * is all the conformance fixtures look at.
 */
function CanonicalText(props: ReactCatalogueProps<ViewComponent>): ReactNode {
  return viewText(props.component);
}

/** A log bound to a node: it follows the source while mounted and draws the lines it has, as the text UI does. */
function BoundLogView(props: ReactCatalogueProps<BoundLog>): ReactNode {
  const { component } = props;
  const snapshot = useLive({
    source: component.source,
    ...(component.tail !== undefined && { tail: component.tail }),
  });

  return viewText(withLiveLogs({ component, live: { snapshot: () => snapshot } }));
}

/** An inline log is its canonical text; a bound one follows its source (a component of its own, for its hook). */
function Log(props: ReactCatalogueProps<ViewComponentOf<'log'>>): ReactNode {
  const { component } = props;
  const { source } = component;

  if (!source) return viewText(component);

  return createElement(BoundLogView, { ...props, component: { ...component, source } });
}

/** The rendered children, each with a key, as React wants a list of nodes. */
function nodesOf(children: ReactNode): ReactNode[] {
  return Children.toArray(children);
}

/**
 * A container drawn from the children the runtime rendered: `before`, each child, `after`. A
 * container with an `alt` is that text alone, children included (what `alt` means), so its
 * children are not drawn.
 */
function composed(params: {
  component: ViewComponent;
  children: ReactNode;
  before?: string | undefined;
  after?: string | undefined;
}): ReactNode {
  const { component, children, before, after } = params;

  if (component.alt !== undefined) return viewText(component);

  return createElement(Fragment, null, before, ...nodesOf(children), after);
}

function Stack(props: ReactCatalogueProps<ViewComponentOf<'stack'>>): ReactNode {
  return composed({ component: props.component, children: props.children });
}

/** The heading and the actions are the section's own text; the body is its rendered children. */
function Section(props: ReactCatalogueProps<ViewComponentOf<'section'>>): ReactNode {
  const { component, children } = props;

  return composed({
    component,
    children,
    before: viewText({ ...component, children: [] }),
  });
}

/** Each rendered item behind its marker, as the text of a list has it. */
function List(props: ReactCatalogueProps<ViewComponentOf<'list'>>): ReactNode {
  const { component, children } = props;

  if (component.alt !== undefined) return viewText(component);

  return createElement(
    Fragment,
    null,
    ...nodesOf(children).map((item, index) =>
      createElement(Fragment, { key: index }, component.ordered ? `${index + 1}.` : '-', item),
    ),
  );
}

/** The title and the message, then the rendered child, then the buttons (the last line of the text). */
function Confirm(props: ReactCatalogueProps<ViewComponentOf<'confirm'>>): ReactNode {
  const { component, children } = props;
  const lines = viewText(component).split('\n');
  const childLines = viewText(component.child).split('\n').length;

  return composed({
    component,
    children,
    before: lines.slice(0, lines.length - childLines - 1).join('\n'),
    after: lines.at(-1),
  });
}

/**
 * The smallest React catalogue there is: all 16 core components are plain function components.
 * The leaves draw their canonical text as a string, and the containers (a stack, a section, a
 * list, a confirm) are composed from the children the runtime rendered, so the binding (the
 * provider, the surface, one subscription for each view, the catalogue adapter and how children
 * reach a component) is what a conformance run exercises. An app proves its own catalogue the
 * same way, with `mountReactWith`. A button, form, choice, confirm and table inside a mount that
 * gives it handles also take `useAction` and `useLocal` for their id, which is how a mount
 * performs the gestures of an interaction fixture; drawn without a mount they only draw.
 */
export function minimalReactCatalogue(): Catalogue<ReactNode> {
  return defineReactCatalogue({
    stack: Stack,
    section: Section,
    divider: CanonicalText,
    text: CanonicalText,
    code: CanonicalText,
    list: List,
    table: withGestures<ViewComponentOf<'table'>>(CanonicalText),
    kv: CanonicalText,
    progress: CanonicalText,
    link: CanonicalText,
    image: CanonicalText,
    log: Log,
    button: withGestures<ViewComponentOf<'button'>>(CanonicalText),
    form: withGestures<ViewComponentOf<'form'>>(CanonicalText),
    choice: withGestures<ViewComponentOf<'choice'>>(CanonicalText),
    confirm: withGestures<ViewComponentOf<'confirm'>>(Confirm),
  });
}
