/**
 * Listens for the first Ctrl+C only while a command that wants to finish its work asks to, so
 * every other command keeps the default. `once` removes the listener as it fires: a second Ctrl+C
 * meets the default handler and ends the process at once. `stop` removes it otherwise, and must be
 * called however the command ends, an error included.
 */
export function watchInterrupt(): { signal: AbortSignal; stop: () => void } {
  const interrupted = new AbortController();
  const onInterrupt = () => interrupted.abort();

  process.once('SIGINT', onInterrupt);

  return { signal: interrupted.signal, stop: () => process.off('SIGINT', onInterrupt) };
}
