import { afterEach, beforeEach } from 'vitest';
import type { ObjectUrlLog } from './testing.types.js';

/**
 * Replaces the browser's object URLs, which jsdom lacks, with ones that write down every blob an
 * address was made for and every address revoked, so a test can say which are still alive. It
 * installs them before each test and puts back what was there after it. Call it once, at the top
 * of the test file.
 */
export function useObjectUrls(): ObjectUrlLog {
  const log: ObjectUrlLog = {
    created: [],
    revoked: [],
    live: () => log.created.map(({ url }) => url).filter((url) => !log.revoked.includes(url)),
  };
  // Read and put back as plain properties: jsdom has neither function, and a test must not leave its own.
  const original = {
    create: Reflect.get(URL, 'createObjectURL') as unknown,
    revoke: Reflect.get(URL, 'revokeObjectURL') as unknown,
  };

  beforeEach(() => {
    log.created.length = 0;
    log.revoked.length = 0;

    URL.createObjectURL = (blob) => {
      const url = `blob:test/${log.created.length + 1}`;

      log.created.push({ url, blob: blob as Blob });

      return url;
    };

    URL.revokeObjectURL = (url) => {
      log.revoked.push(url);
    };
  });

  afterEach(() => {
    Reflect.set(URL, 'createObjectURL', original.create);
    Reflect.set(URL, 'revokeObjectURL', original.revoke);
  });

  return log;
}
