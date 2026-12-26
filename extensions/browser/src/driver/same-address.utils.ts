/** Whether two addresses are the same one, as a browser writes them. */
export function sameAddress(params: { first: string; second: string }): boolean {
  const { first, second } = params;

  return (
    URL.canParse(first) && URL.canParse(second) && new URL(first).href === new URL(second).href
  );
}
