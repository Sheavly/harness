import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import type { BrowserToolName } from '../approval/origin-approvals.types.js';
import type { DriverPage, PageFailure, PageLocation } from '../driver/browser-driver.types.js';
import { PAGE_FAILURE_MESSAGES } from '../driver/driver.constants.js';
import { BrowserUnavailableError, PageActionError } from '../driver/driver.errors.js';
import {
  ACTION_FAILED_MESSAGE,
  NOT_OPEN_MESSAGE,
  REFUSAL_MESSAGES,
} from './browser-tools.constants.js';
import type { BrowserToolsServices, Execution } from './browser-tools.types.js';
import { bodyOf, bytesToRead, describePage } from './browser-tools.utils.js';

function reasonOf(code: PageFailure): 'forbidden' | 'not_found' | 'unavailable' {
  if (code === 'blocked') {
    return 'forbidden';
  }

  return code === 'element-not-found' ? 'not_found' : 'unavailable';
}

/**
 * What a failure becomes for the model: one fixed sentence, never the text a library, a page or
 * a server wrote. A refused visit says why in the words of the refusal code; what is not one of
 * ours is reported through `onProblem` and read as a failed action.
 */
function toolFailure(params: {
  services: BrowserToolsServices;
  caughtError: unknown;
  signal: AbortSignal;
}): ToolCallError {
  const { services, caughtError, signal } = params;

  if (signal.aborted) {
    return new ToolCallError({ reason: 'unavailable', message: PAGE_FAILURE_MESSAGES.cancelled });
  }

  if (caughtError instanceof ToolCallError) {
    return caughtError;
  }

  if (caughtError instanceof PageActionError) {
    const refusal = caughtError.code === 'blocked' ? services.sessions.lastRefusal() : undefined;
    const message = refusal ? REFUSAL_MESSAGES[refusal] : caughtError.message;

    return new ToolCallError({ reason: reasonOf(caughtError.code), message });
  }

  services.onProblem(caughtError);

  return new ToolCallError({
    reason: 'unavailable',
    message:
      caughtError instanceof BrowserUnavailableError ? caughtError.message : ACTION_FAILED_MESSAGE,
  });
}

/**
 * Runs one call on the browser's page, for the tool and call that made it, so a question to the
 * user is for that call and a cancelled call stops. `needsBrowser` refuses a call when none is
 * open, so a tool that only reads does not start one. Throws only a `ToolCallError`.
 */
export async function runBrowserAction<T>(params: {
  services: BrowserToolsServices;
  tool: BrowserToolName;
  execution: Execution;
  needsBrowser: boolean;
  run: (page: DriverPage) => Promise<T>;
}): Promise<T> {
  const { services, tool, execution, needsBrowser, run } = params;

  if (needsBrowser && !services.sessions.isRunning()) {
    throw new ToolCallError({ reason: 'unavailable', message: NOT_OPEN_MESSAGE });
  }

  try {
    return await services.sessions.act({
      run,
      context: { tool, callId: execution.context.callId, signal: execution.signal },
    });
  } catch (caughtError) {
    throw toolFailure({ services, caughtError, signal: execution.signal });
  }
}

/**
 * Visits `url` in the browser. The address is held to the URL policy and the block list before
 * any browser is started, so a refused address starts nothing and asks no one; the visit then goes
 * through the same guard as every request, which asks about a new origin.
 */
export async function visitPage(params: {
  services: BrowserToolsServices;
  tool: BrowserToolName;
  execution: Execution;
  url: string;
  needsBrowser: boolean;
}): Promise<PageLocation> {
  const { services, url, execution } = params;
  const screened = services.sessions.screen(url);

  if (!screened.allowed) {
    throw new ToolCallError({ reason: 'forbidden', message: REFUSAL_MESSAGES[screened.reason] });
  }

  return runBrowserAction({
    ...params,
    run: (page) => page.goto({ url: screened.url, signal: execution.signal }),
  });
}

/** A tool that reads the page: its text, cut to the limit and fenced as data. */
export function readPage(params: {
  services: BrowserToolsServices;
  tool: BrowserToolName;
  execution: Execution;
  read: (params: { page: DriverPage; maxBytes: number }) => Promise<string>;
}): Promise<string> {
  const { services, read } = params;
  const { maxPageBytes } = services.settings;

  return runBrowserAction({
    ...params,
    needsBrowser: true,
    run: async (page) => {
      // More than the limit is read: what is shown is cleaned and escaped before it is cut.
      const raw = await read({ page, maxBytes: bytesToRead(maxPageBytes) });
      const { text, cut } = bodyOf({ raw, maxBytes: maxPageBytes });

      return describePage({
        body: text,
        cut,
        maxBytes: maxPageBytes,
        location: await page.location(),
      });
    },
  });
}
