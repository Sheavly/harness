/**
 * What `record` holds under `key` as its own entry, else nothing. A name of a view is never read
 * through the prototype: a field called `constructor` has no value until the user gives it one.
 */
export function ownRead<Value>(params: {
  record: Readonly<Record<string, Value>>;
  key: string;
}): Value | undefined {
  const { record, key } = params;

  return Object.hasOwn(record, key) ? record[key] : undefined;
}
