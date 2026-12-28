import type { TaskStarter } from '@sheavly/extension/run-services/run-services.types';
import type { WorkInput } from '@sheavly/runtime/tasks/work.types';
import type { OriginApprovals } from '../approval/origin-approvals.service.js';
import type { BrowserToolName, VisitCallId } from '../approval/origin-approvals.types.js';
import type { BrowserDriver } from '../driver/browser-driver.types.js';
import type { BrowserSettings } from '../settings/browser-settings.types.js';

/** The tool call an action belongs to: who an approval question is for, and when to give up. */
export type ActionContext = {
  tool: BrowserToolName;
  callId: VisitCallId;
  signal: AbortSignal;
};

/** What one session of the browser is made from. */
export type BrowserSessionsOptions = {
  driver: BrowserDriver;
  /** Where the browser's work starts, so it is a node a user can see and stop. */
  tasks: TaskStarter;
  /** The agent session that owns the browser: it ends the browser when it ends. */
  ownerSession: WorkInput['sessionId'];
  /**
   * Takes a place among the conversation's browsers before one starts (throws `BrowserLimitError`
   * past the limit) and returns the function that gives it back.
   */
  takeSlot: () => () => void;
  settings: BrowserSettings;
  gate: OriginApprovals;
  /** The browser program to start, from the setting or the usual places. */
  findExecutable: (configured: string) => Promise<string>;
  makeProfileDir: () => Promise<string>;
  removeProfileDir: (dir: string) => Promise<void>;
  /** Use the browser's own sandbox; a container that cannot turns it off. */
  sandbox: boolean;
  /** How long a browser may take to close before it is killed. */
  closeGraceMs: number;
  /** How long one request on the network may take. */
  requestTimeoutMs: number;
  /** The largest response the browser is given. */
  maxResponseBytes: number;
  /** Told of a failure that no call is waiting on. */
  onProblem: (caughtError: unknown) => void;
};
