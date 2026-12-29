import { serviceWork, startWork } from '@sheavly/runtime/tasks/work.utils';
import type {
  VisitDecision,
  VisitRefusal,
  VisitRequest,
} from '../approval/origin-approvals.types.js';
import type { DriverBrowser, DriverPage, RequestGuard } from '../driver/browser-driver.types.js';
import { DownloadRefusedError, PageActionError } from '../driver/driver.errors.js';
import { bounded } from '../driver/driver-timing.helper.js';
import { BROWSER_WORK_DESCRIPTION } from './browser-sessions.constants.js';
import type { ActionContext, BrowserSessionsOptions } from './browser-sessions.types.js';
import { decideRequest, verdictOf } from './request-guard.helper.js';

/** The page the browser has open. */
type Running = { page: DriverPage };

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (caughtError: unknown) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (caughtError: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });

  return { promise, resolve, reject };
}

/** Settles when any of the signals aborts or the browser ends, whichever is first. */
function untilEnd(params: {
  signals: readonly AbortSignal[];
  closed: Promise<void>;
}): Promise<void> {
  return new Promise((resolve) => {
    void params.closed.then(resolve);

    for (const signal of params.signals) {
      if (signal.aborted) {
        resolve();
      } else {
        signal.addEventListener('abort', () => resolve(), { once: true });
      }
    }
  });
}

/**
 * The browser of one agent session (`ownerSession`). It starts on the first use as background work
 * of the kind `browser.session` owned by that session, so it is a node under that agent that a
 * user can see and stop, and it ends with that work: when it is cancelled, when its session ends,
 * when the extension is deactivated, when the browser closes or crashes. Its profile folder is new
 * for each browser and removed when it ends, and nothing is kept between browsers. Tool calls of
 * that agent take turns on its one page; other agents have browsers of their own.
 */
export class BrowserSessions {
  private running: Promise<Running> | undefined;
  private ended: Promise<void> = Promise.resolve();
  private stop: AbortController | undefined;
  private action: (ActionContext & Pick<VisitRequest, 'approvedOnce'>) | undefined;
  private refusal: VisitRefusal | undefined;
  private queue: Promise<void> = Promise.resolve();
  private readonly shutdown = new AbortController();

  constructor(private readonly options: BrowserSessionsOptions) {}

  /**
   * What decides every request of the browser. A navigation inside a tool call may ask the user
   * about a new origin, for that call; a navigation the page starts on its own never asks, and a
   * script, image or fetch is held to the URL policy only.
   */
  readonly guard: RequestGuard = async (request) => {
    const decision = await decideRequest({
      gate: this.options.gate,
      strict: this.options.settings.blockThirdPartyRequests,
      call: this.action,
      request,
    });

    if (!decision.allowed && request.kind === 'navigation' && this.action) {
      this.refusal = decision.reason;
    }

    return verdictOf(decision);
  };

  /**
   * Runs `run` on the page, starting the browser first if it is not running. Calls take turns, so
   * one never sees the page in the middle of another's navigation, and a call that is cancelled
   * while it waits for its turn stops waiting.
   */
  async act<T>(params: {
    context: ActionContext;
    run: (page: DriverPage) => Promise<T>;
  }): Promise<T> {
    const { context, run } = params;
    const previous = this.queue;
    let release: () => void = () => undefined;

    this.queue = new Promise<void>((resolve) => {
      release = resolve;
    });

    // What this call sets as the running action, so the end of this call clears only that: a call
    // that gave up waiting for its turn never set one, and the call that holds the page still has its.
    let mine: BrowserSessions['action'];

    try {
      await bounded({
        operation: previous,
        ms: this.options.settings.actionTimeoutMs * 4,
        signal: context.signal,
      });

      // The wait above is already over when nothing was ahead, so a cancelled call is stopped here.
      if (context.signal.aborted) {
        throw new PageActionError('cancelled');
      }

      const { page } = await this.ensure();

      // The session can end while the browser starts: the page then is one that is being closed.
      this.refuseAfterShutdown();

      mine = { ...context, approvedOnce: new Set() };
      this.action = mine;
      this.refusal = undefined;

      const result = await run(page);

      // An end during the call stops the call too, so nothing reports success for a closed browser.
      this.refuseAfterShutdown();

      return result;
    } finally {
      if (mine !== undefined && this.action === mine) {
        this.action = undefined;
      }

      release();
    }
  }

  /**
   * Holds an address to the URL policy and the block list alone, before any browser is started or
   * anyone is asked. An allowed answer carries the address to visit.
   */
  screen(url: unknown): VisitDecision {
    // The agent itself asks here, so it reaches as far as an address can be reached.
    return this.options.gate.checkSubresource({ url, reach: 'loopback' });
  }

  /** Whether a browser is started or starting. */
  isRunning(): boolean {
    return this.running !== undefined;
  }

  /**
   * Why the last navigation of the call that ran last was refused, for the tool to tell the
   * model; a fixed code that holds no address. Read it right after the call fails.
   */
  lastRefusal(): VisitRefusal | undefined {
    return this.refusal;
  }

  /** Closes the browser if it is open; the next call starts a new one, with a new profile. */
  async close(): Promise<void> {
    this.stop?.abort();
    await this.ended;
  }

  /** Ends the browser for good, when the extension is deactivated. Nothing starts afterwards. */
  async dispose(): Promise<void> {
    this.shutdown.abort();
    await this.ended;
  }

  private refuseAfterShutdown(): void {
    if (this.shutdown.signal.aborted) {
      throw new PageActionError('page-closed');
    }
  }

  private async ensure(): Promise<Running> {
    this.refuseAfterShutdown();

    this.running ??= this.launch();

    try {
      return await this.running;
    } catch (caughtError) {
      this.running = undefined;

      throw caughtError;
    }
  }

  private launch(): Promise<Running> {
    const ready = deferred<Running>();
    const ended = deferred<undefined>();
    const stop = new AbortController();
    // Before anything starts, so a call past the limit fails with nothing to clean up. The place is
    // given back when the work ends, after the process is gone and the profile removed.
    const giveBack = this.options.takeSlot();

    try {
      startWork({
        tasks: this.options.tasks,
        work: serviceWork({
          command: 'browser',
          description: BROWSER_WORK_DESCRIPTION,
          sessionId: this.options.ownerSession,
          run: async ({ signal }) => {
            try {
              return await this.runBrowser({ signal, stop, ready });
            } finally {
              this.running = undefined;
              giveBack();
              ended.resolve(undefined);
            }
          },
        }),
      });
    } catch (caughtError) {
      giveBack();

      throw caughtError;
    }

    this.stop = stop;
    this.ended = ended.promise;

    return ready.promise;
  }

  /** The browser's whole life, as the work: start it, hand the page over, wait for the end, clean up. */
  private async runBrowser(params: {
    signal: AbortSignal;
    stop: AbortController;
    ready: Deferred<Running>;
  }): Promise<{ exitCode: number }> {
    const { signal, stop, ready } = params;
    let browser: DriverBrowser | undefined;
    let profileDir: string | undefined;

    try {
      profileDir = await this.options.makeProfileDir();
      browser = await this.start(profileDir);
      ready.resolve({ page: await browser.openPage() });
    } catch (caughtError) {
      ready.reject(caughtError);
      await this.finish({ browser, profileDir });

      return { exitCode: 1 };
    }

    await untilEnd({
      signals: [signal, stop.signal, this.shutdown.signal],
      closed: browser.closed,
    });
    await this.finish({ browser, profileDir });

    return { exitCode: 0 };
  }

  private async start(profileDir: string): Promise<DriverBrowser> {
    const { settings } = this.options;
    const executablePath = await this.options.findExecutable(settings.executablePath);

    return this.options.driver.launch({
      executablePath,
      profileDir,
      headless: settings.headless,
      guard: this.guard,
      sandbox: this.options.sandbox,
      // A download refused is the driver doing its job. A page's failed requests never get here.
      onProblem: (caughtError) => {
        if (!(caughtError instanceof DownloadRefusedError)) {
          this.options.onProblem(caughtError);
        }
      },
      limits: {
        actionTimeoutMs: settings.actionTimeoutMs,
        maxPages: settings.maxPages,
        requestTimeoutMs: this.options.requestTimeoutMs,
        maxResponseBytes: this.options.maxResponseBytes,
      },
    });
  }

  /** Closes the browser (killing it after the grace) and removes its profile; reports, never throws. */
  private async finish(params: {
    browser: DriverBrowser | undefined;
    profileDir: string | undefined;
  }): Promise<void> {
    const { browser, profileDir } = params;

    try {
      await browser?.close({ graceMs: this.options.closeGraceMs });
    } catch (caughtError) {
      this.options.onProblem(caughtError);
    }

    try {
      if (profileDir !== undefined) {
        await this.options.removeProfileDir(profileDir);
      }
    } catch (caughtError) {
      this.options.onProblem(caughtError);
    }
  }
}
