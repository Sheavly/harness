/** True when both lists hold the same elements (`===`), in the same order. */
export function sameElements(params: { a: readonly unknown[]; b: readonly unknown[] }): boolean {
  const { a, b } = params;

  return a.length === b.length && a.every((element, index) => element === b[index]);
}
