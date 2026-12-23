import type { ToolContext } from '@sheavly/core/tool/tool.types';
import type { BrowserSessions } from '../session/browser-sessions.service.js';
import type { BrowserSettings } from '../settings/browser-settings.types.js';

/** The call a tool runs for: its abort signal and the call's own context. */
export type Execution = { signal: AbortSignal; context: ToolContext };

/** What the browser tools are made from. */
export type BrowserToolsServices = {
  sessions: BrowserSessions;
  settings: BrowserSettings;
  /** Told of a failure a tool turned into a fixed message, so it is not lost. */
  onProblem: (caughtError: unknown) => void;
};
