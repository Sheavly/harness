/**
 * A source of random bytes for the session store that works once and fails on its second call: the
 * code is made at the first call and the session key at the second, so a code exchange made with it
 * fails after the code was spent. Each call that works returns bytes filled with the call number.
 * Tests only.
 */
export function randomBytesFailingOnSecondCall(): (size: number) => Buffer {
  let calls = 0;

  return (size) => {
    calls += 1;

    if (calls === 2) throw new RangeError('the system could not make a random key');

    return Buffer.alloc(size, calls);
  };
}
