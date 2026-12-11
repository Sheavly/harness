/** Resolves on a later turn of the event loop, after the work already waiting for it. */
export function yieldTurn(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}
