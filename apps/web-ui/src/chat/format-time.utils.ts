/** A time given in epoch milliseconds, as the user's locale writes a date and a time. */
export function formatTime(milliseconds: number): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
    milliseconds,
  );
}
