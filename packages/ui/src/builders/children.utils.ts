import type { AuthoredComponent } from '../authoring/authoring.types.js';
import type { ActionInput, ActionRef, Child } from './builders.types.js';

/** The children that are components: `false`, `null`, `undefined`, `0` and `''` are dropped. */
export function withoutFalsy(children: readonly Child[]): AuthoredComponent[] {
  return children.filter((child): child is AuthoredComponent => Boolean(child));
}

/** An action reference from the shorthand a builder takes: a name alone means `{ name }`. */
export function actionRefOf(action: ActionInput): ActionRef {
  return typeof action === 'string' ? { name: action } : action;
}

/** A props object is a plain object with no `type`; a component always has one, an array is neither. */
function isProps<P extends object>(value: P | Child): value is P {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !('type' in value);
}

/**
 * Splits a container builder's arguments into its props (a first argument that is an object with
 * no `type`, so not a component) and its children, with the falsy ones dropped.
 */
export function splitContainerArgs<P extends object>(
  args: readonly (P | Child)[],
): { props: P | undefined; children: AuthoredComponent[] } {
  const [first, ...rest] = args;
  const hasProps = first !== undefined && isProps(first);
  const candidates = hasProps ? rest : args;

  return {
    props: hasProps ? first : undefined,
    children: candidates.filter((child): child is AuthoredComponent => Boolean(child)),
  };
}
