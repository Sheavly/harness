import type { WorkInput } from '@sheavly/runtime/tasks/work.types';
import type { BrowserSessions } from './browser-sessions.service.js';

/** The id of an agent session, as the work it owns names it. */
export type AgentSessionId = WorkInput['sessionId'];

/** What a fleet is made from. */
export type BrowserFleetOptions = {
  /** The session a call without one belongs to. */
  main: AgentSessionId;
  /** The most browsers alive at once. */
  max: number;
  /** Makes the browser of one session; it must take its place with `takeSlot` before it starts. */
  create: (params: { session: AgentSessionId; takeSlot: () => () => void }) => BrowserSessions;
};
