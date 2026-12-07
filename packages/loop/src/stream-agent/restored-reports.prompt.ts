/**
 * The report of a sub-agent that completed but whose stored history proved damaged when the
 * conversation was reopened. It says so in the report's place, so the model does not take the
 * sub-agent for one the user stopped or one that found nothing, and tells it what to do. Fixed
 * text: nothing the history held is in it.
 */
export const UNREADABLE_REPORT_TEXT =
  'This sub-agent completed, but its stored history could not be read, so its report is lost. Nothing it found is known here: do not assume it reported anything, and if you still need it, check what it may already have changed before you start its work again.';
