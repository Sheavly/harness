/** A call a test settles by hand: it stays in flight until `resolve` or `reject` is called. */
type HeldCall = { resolve: () => void; reject: (thrown: unknown) => void };

/**
 * An `answer` for a fake port whose calls stay in flight until the test settles them, in the order
 * they were made: `calls[0]` is the first call the port received.
 */
export function heldCalls(): { calls: HeldCall[]; answer: () => Promise<void> } {
  const calls: HeldCall[] = [];
  const answer = () =>
    new Promise<void>((resolve, reject) => {
      calls.push({ resolve, reject });
    });

  return { calls, answer };
}
