/**
 * Test-only: a live stream of `Item`s, as a backend sends it to everyone following: each follower
 * gets the items published after `follow()` was called, in order, and its stream never ends of its
 * own. A fake server's route answers with `follow()`.
 */
export function liveFeed<Item>() {
  const followers = new Set<(item: Item) => void>();

  function follow(): AsyncGenerator<Item> {
    const waiting: Item[] = [];
    let wake: (() => void) | undefined;
    const push = (item: Item) => {
      waiting.push(item);
      wake?.();
    };

    // Subscribed now, not at the first pull: what is published between the two is kept, as a real
    // backend's connection keeps what it is sent from the moment it is accepted.
    followers.add(push);

    async function* read(): AsyncGenerator<Item> {
      try {
        while (true) {
          const [next] = waiting;

          if (waiting.length > 0) {
            waiting.shift();
            yield next as Item;
            continue;
          }

          await new Promise<void>((resolve) => (wake = resolve));
        }
      } finally {
        followers.delete(push);
      }
    }

    return read();
  }

  return {
    follow,
    /** Sends `items` to everyone following now. */
    publish: (...items: Item[]) => {
      for (const item of items) for (const push of followers) push(item);
    },
  };
}
