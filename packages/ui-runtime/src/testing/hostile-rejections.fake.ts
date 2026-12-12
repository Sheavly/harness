/** What a port answers with when it rejects with `thrown`, whatever that is (not only an Error). */
export function rejectingWith(thrown: unknown): PromiseLike<never> {
  return {
    then: (_resolve, reject) => {
      reject?.(thrown);

      return Promise.resolve() as Promise<never>;
    },
  };
}

/** One thing a port may reject with that a runtime must read without being hurt by it. */
type HostileRejection = { name: string; thrown: unknown; unreadable: boolean };

/**
 * Rejections made to hurt a reader: a proxy whose trap throws, a revoked proxy, an object whose
 * prototype holds a getter that throws, and values that are no object at all. `unreadable` says the
 * runtime cannot even read them (and counts that); the rest are read as "no status".
 */
export function hostileRejections(): HostileRejection[] {
  const trapped = new Proxy(
    {},
    {
      getOwnPropertyDescriptor: () => {
        throw new Error('trap');
      },
    },
  );
  const { proxy: revoked, revoke } = Proxy.revocable({}, {});
  const inherited = Object.create(
    Object.defineProperty({}, 'status', {
      get: () => {
        throw new Error('inherited getter');
      },
    }),
  ) as object;

  revoke();

  return [
    { name: 'a proxy whose trap throws', thrown: trapped, unreadable: true },
    { name: 'a revoked proxy', thrown: revoked, unreadable: true },
    { name: 'a getter on the prototype chain that throws', thrown: inherited, unreadable: false },
    { name: 'a string', thrown: 'x'.repeat(10_000), unreadable: false },
    { name: 'null', thrown: null, unreadable: false },
    { name: 'undefined', thrown: undefined, unreadable: false },
    { name: 'a number', thrown: 404, unreadable: false },
  ];
}
