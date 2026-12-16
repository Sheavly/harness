/**
 * Every value of one header, in the order sent, from the raw name, value list of a request. Node's
 * parsed `headers` hides a header sent twice (it keeps the first or joins them), and the gateway
 * refuses a request that repeats a header it relies on, so it reads the raw list. `name` is lower
 * case.
 */
export function headerValues(params: { rawHeaders: readonly string[]; name: string }): string[] {
  const { rawHeaders, name } = params;
  const values: string[] = [];

  for (let index = 0; index + 1 < rawHeaders.length; index += 2) {
    if (rawHeaders[index]?.toLowerCase() === name) values.push(rawHeaders[index + 1] ?? '');
  }

  return values;
}
