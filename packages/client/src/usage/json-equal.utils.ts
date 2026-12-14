function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isEqualList(params: { left: unknown[]; right: unknown[] }): boolean {
  const { left, right } = params;

  return (
    left.length === right.length &&
    left.every((item, index) => isEqualJson({ left: item, right: right[index] }))
  );
}

function isEqualRecord(params: {
  left: Record<string, unknown>;
  right: Record<string, unknown>;
}): boolean {
  const { left, right } = params;
  const keys = Object.keys(left);

  return (
    keys.length === Object.keys(right).length &&
    keys.every(
      (key) => Object.hasOwn(right, key) && isEqualJson({ left: left[key], right: right[key] }),
    )
  );
}

/**
 * Whether two parsed JSON values hold the same data: primitives by value, arrays by position,
 * objects by key whatever their order. It is for values that came out of `JSON.parse` or a schema
 * over it, so a `Date`, `Map` or class instance is not supported (it compares as an object of its
 * own keys). It has no depth limit and does not detect a cycle: a cyclic or absurdly deep value
 * throws `RangeError` (the stack), which the backend's JSON never gives it.
 */
export function isEqualJson(params: { left: unknown; right: unknown }): boolean {
  const { left, right } = params;

  if (Array.isArray(left) && Array.isArray(right)) return isEqualList({ left, right });
  if (isRecord(left) && isRecord(right)) return isEqualRecord({ left, right });

  return Object.is(left, right);
}
