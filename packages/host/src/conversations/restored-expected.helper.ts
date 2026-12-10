import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import { isStoppedToolResult } from '@sheavly/loop/stream-agent/restored-reports.helper';

/** Whether `message` is a model's final reply: an assistant message that asks for no tool. */
const isFinalReply = (message: HistoryMessage | undefined): boolean =>
  message?.role === 'assistant' && message.toolCalls.length === 0;

/**
 * How many reports a sub-agent's stored history says it owes: one for each run that completed,
 * one for the latest run when it did not (it was cut off), and one for an earlier run that was cut
 * off by a process ending and then continued. A run starts at a user message with an `id` (the
 * task it started with, and each message that continued it; a steering message sent while it ran
 * has none) and goes on to the next such message. One that ends in a final reply completed. One
 * that ends otherwise was interrupted: by a correction that started the next run, which is silent
 * (no report is owed), or by the process ending, whose report is owed.
 *
 * The rule that tells them apart: a run a correction stopped holds a tool result the loop wrote
 * for a call the stop cut short (`isStoppedToolResult`); a run the process ending cut holds none
 * (the reopen's own placeholder has another text, and a run cut between calls has no placeholder
 * at all). So an unfinished earlier run with no such result is counted as cut off. This is not
 * airtight: a correction that stopped a run outside a tool call leaves no mark, and counts as cut
 * off, so a reopen may owe one interrupted notice that the correction already made silent. That
 * is the safe side, since an extra notice is told once and a lost report never is. A history with
 * no run counts none.
 */
export function reportsExpectedOf(messages: readonly HistoryMessage[]): number {
  const starts = messages.flatMap((message, index) =>
    message.role === 'user' && message.id !== undefined ? [index] : [],
  );
  const lastIndex = starts.length - 1;

  return starts.reduce((expected, start, run) => {
    const end = run === lastIndex ? messages.length : (starts[run + 1] ?? messages.length);
    const completed = isFinalReply(messages[end - 1]);
    const stopped = messages.slice(start, end).some(isStoppedToolResult);

    return expected + (completed || run === lastIndex || !stopped ? 1 : 0);
  }, 0);
}
