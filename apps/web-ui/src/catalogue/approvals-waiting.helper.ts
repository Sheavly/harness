import { createContext, useContext } from 'react';

/**
 * How many approvals wait for the user's answer, which the conversation page sets and a media
 * component reads: while the user types into a live view, an approval that arrives must not wait
 * unseen behind it, so the capture indicator says so. Zero where nothing sets it.
 */
export const ApprovalsWaitingContext = createContext(0);

/** How many approvals wait for an answer now. */
export function useApprovalsWaiting(): number {
  return useContext(ApprovalsWaitingContext);
}
