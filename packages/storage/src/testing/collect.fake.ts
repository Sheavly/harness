/** Test-only: everything `source` yields, in order. */
export async function collect<T>(source: AsyncIterable<T>): Promise<T[]> {
  const read: T[] = [];

  for await (const entry of source) read.push(entry);

  return read;
}
