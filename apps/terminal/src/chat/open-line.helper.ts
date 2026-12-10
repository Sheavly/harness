/**
 * `write` that remembers whether what it wrote last left a line open: a reply streams as it
 * comes, so the text of a block written between two of its deltas must start on a line of its
 * own. Bytes are passed on as they are.
 */
export function trackOpenLine(write: (text: string) => void): {
  write: (text: string) => void;
  open: () => boolean;
} {
  let open = false;

  return {
    write: (text) => {
      if (text !== '') open = !text.endsWith('\n');
      write(text);
    },
    open: () => open,
  };
}
