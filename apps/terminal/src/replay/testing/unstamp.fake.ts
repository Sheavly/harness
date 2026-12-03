import { editChannelLines } from './conversation.fake.js';

/** `line` (a JSON object) without its `order`: an entry as a release before stamping stored it. */
function withoutOrder(line: string): string {
  const parsed: unknown = JSON.parse(line);

  if (typeof parsed !== 'object' || parsed === null) throw new Error('not an object');

  return JSON.stringify(
    Object.fromEntries(Object.entries(parsed).filter(([key]) => key !== 'order')),
  );
}

/**
 * Test-only: takes the stamp off the second entry of `channel` in `folder` (the one after its
 * opening). An entry with no stamp is older than any stamped one, so it is out of order after the
 * opening, which is stamped.
 */
export async function unstampSecondEntry(params: {
  folder: string;
  channel: string;
}): Promise<void> {
  await editChannelLines({
    ...params,
    edit: ([first, second, ...rest]) => [first ?? '', withoutOrder(second ?? '{}'), ...rest],
  });
}
