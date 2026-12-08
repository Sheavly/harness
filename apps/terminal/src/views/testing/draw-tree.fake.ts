import { createElement, type ReactNode } from 'react';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import { KvView } from '../kv.component.js';
import { LinkView } from '../link.component.js';
import { ListView } from '../list.component.js';
import { LogView } from '../log.component.js';
import { ProgressView } from '../progress.component.js';
import { SectionView } from '../section.component.js';
import { StackView } from '../stack.component.js';
import { TableView } from '../table.component.js';
import { TextView } from '../text.component.js';
import { widthClassOf } from '../width-class.utils.js';
import { drawRaw, drawRows } from './draw-view.fake.js';

type TreeParams = {
  component: ViewComponent;
  columns: number;
  noColor?: boolean;
  theme?: 'default' | 'colorblind';
};

/**
 * `component` drawn as the runtime draws it: the width class of `columns` in the context, each
 * child rendered first and handed to its parent as the React binding hands it. Only the
 * components of this module's catalogue so far; any other type draws nothing.
 */
function treeNode(params: {
  component: ViewComponent;
  widthClass: 'narrow' | 'medium' | 'wide';
}): ReactNode {
  const { component, widthClass } = params;
  const context = {
    widthClass,
    render: (child: ViewComponent) => treeNode({ component: child, widthClass }),
  };
  const children = (list: readonly ViewComponent[]) => list.map((child) => context.render(child));

  switch (component.type) {
    case 'stack':
      return createElement(StackView, { component }, ...children(component.children));
    case 'section':
      return createElement(SectionView, { component }, ...children(component.children));
    case 'list':
      return createElement(ListView, { component }, ...children(component.items));
    case 'kv':
      return createElement(KvView, { component, context });
    case 'table':
      return createElement(TableView, { component, context });
    case 'log':
      return createElement(LogView, { component });
    case 'text':
      return createElement(TextView, { component });
    case 'progress':
      return createElement(ProgressView, { component });
    case 'link':
      return createElement(LinkView, { component });
    default:
      return null;
  }
}

/** A tree of components as one string per row, escape codes stripped, at `columns`. */
export function drawTreeRows(params: TreeParams): string[] {
  const { component, columns } = params;

  return drawRows({ ...params, node: treeNode({ component, widthClass: widthClassOf(columns) }) });
}

/** A tree of components as a terminal would be sent it, escape codes included. */
export function drawTreeRaw(params: TreeParams): string {
  const { component, columns } = params;

  return drawRaw({ ...params, node: treeNode({ component, widthClass: widthClassOf(columns) }) });
}
