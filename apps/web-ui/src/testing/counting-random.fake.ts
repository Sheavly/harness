/**
 * A source of "random" bytes that is predictable: the first call returns bytes that are all 1, the
 * second all 2, and so on. Distinct per call, so a test can tell a code from a session id and
 * knows what a guess must differ from. Tests only: nothing in production may use it.
 */
export function countingRandom(): (size: number) => Buffer {
  let counter = 0;

  return (size) => {
    counter += 1;

    return Buffer.alloc(size, counter);
  };
}
