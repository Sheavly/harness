import type {
  AuthoredDivider,
  AuthoredList,
  AuthoredSection,
  AuthoredStack,
} from '../authoring/authoring.types.js';
import type { Child, DividerProps, ListProps, SectionProps, StackProps } from './builders.types.js';
import { splitContainerArgs, withoutFalsy } from './children.utils.js';

/** `stack(a, b)` or `stack({ id, gap }, a, b)`: falsy children are dropped. */
export function stack(...args: readonly (StackProps | Child)[]): AuthoredStack {
  const { props, children } = splitContainerArgs(args);

  return { ...props, type: 'stack', children };
}

/** `section({ title, level, ... }, a, b)`: the props come first, as a section needs a title. */
export function section(...args: readonly [SectionProps, ...Child[]]): AuthoredSection {
  const [props, ...children] = args;

  return { ...props, type: 'section', children: withoutFalsy(children) };
}

/** `list(a, b)` or `list({ ordered: true }, a, b)`: each child is one item. */
export function list(...args: readonly (ListProps | Child)[]): AuthoredList {
  const { props, children } = splitContainerArgs(args);

  return { ...props, type: 'list', items: children };
}

export function divider(props?: DividerProps): AuthoredDivider {
  return { ...props, type: 'divider' };
}
