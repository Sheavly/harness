/**
 * Test-only: `source` read as it is, and `onClose` told each time a reader of it is closed
 * (`iterator.return()`), the way a loop that stops early closes its reader. A reader that is not
 * closed keeps its file open.
 */
export function closingSpy<T>(source: AsyncIterable<T>, onClose: () => void): AsyncIterable<T> {
  return {
    [Symbol.asyncIterator]() {
      const reader = source[Symbol.asyncIterator]();

      return {
        next: () => reader.next(),
        return: async () => {
          onClose();

          return reader.return ? reader.return() : { done: true, value: undefined };
        },
      };
    },
  };
}
