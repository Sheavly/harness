/**
 * Values that are not what a typed item claims, each one a way reading it can throw: what a
 * presenter must answer with a view and never with an exception. The wire's types forbid them, but
 * an item reaches a presenter from code that may not have been parsed, and a presenter's contract
 * does not depend on that.
 */

/** An object that holds itself: `JSON.stringify` throws on it. */
function circular(): Record<string, unknown> {
  const value: Record<string, unknown> = {};

  value.self = value;

  return value;
}

/** An object nested `depth` levels, built without recursion: `JSON.stringify` overflows the stack on it. */
function nested(depth: number): Record<string, unknown> {
  let value: Record<string, unknown> = {};

  for (let level = 0; level < depth; level += 1) value = { value };

  return value;
}

/** Each value that makes `JSON.stringify` throw, or answer `undefined`, by what is wrong with it. */
export function unwritableInputs(): Record<string, () => unknown> {
  return {
    'a cycle': circular,
    'a BigInt': () => ({ big: 10n }),
    'a toJSON that throws': () => ({
      toJSON() {
        throw new TypeError('no JSON for this');
      },
    }),
    'a getter that throws': () =>
      Object.defineProperty({}, 'field', {
        enumerable: true,
        get() {
          throw new TypeError('no field for this');
        },
      }),
    'a function (stringified to undefined)': () => () => 1,
    'a symbol (stringified to undefined)': () => Symbol('s'),
    '100,000 levels of nesting': () => nested(100_000),
  };
}

/** `item` with the fields in `fields` replaced, whatever their type: a malformed item of the same type. */
export function malformed<Item extends object>(item: Item, fields: Record<string, unknown>): Item {
  return { ...item, ...fields };
}
