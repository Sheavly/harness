import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll } from 'vitest';
import type {
  DriverBrowser,
  DriverLimits,
  DriverPage,
  LaunchParams,
  NetworkAccess,
  RequestGuard,
} from '../driver/browser-driver.types.js';
import { findBrowserExecutable } from '../driver/browser-executable.helper.js';
import { BrowserUnavailableError } from '../driver/driver.errors.js';
import { pinnedAgent } from '../driver/pinned-network.helper.js';
import { PlaywrightDriver } from '../driver/playwright-driver.service.js';
import type { PageServer, RealWorld } from './testing.types.js';
import { decideUrl } from '../url-policy/url-policy.utils.js';

/** The browser on this machine, or undefined: the tests that need one skip when there is none. */
export async function findSystemBrowser(): Promise<string | undefined> {
  try {
    return await findBrowserExecutable({ configured: '' });
  } catch (caughtError) {
    if (caughtError instanceof BrowserUnavailableError) {
      return undefined;
    }

    throw caughtError;
  }
}

/**
 * The name of a real-browser suite: the plain title when a browser was found, so a log that shows
 * the suite shows that it ran, and the title with the reason when there is none and it skips.
 */
export function realBrowserTitle(params: {
  title: string;
  executable: string | undefined;
}): string {
  return params.executable === undefined
    ? `${params.title} (no Chrome or Chromium was found on this machine, so the real-browser tests skip)`
    : params.title;
}

/** Every name resolves to this machine, so a test can visit its own server under a public-looking name. */
export function loopbackNetwork(): NetworkAccess {
  return {
    dispatcherFor: async ({ onSocket }) =>
      pinnedAgent({ addresses: [{ address: '127.0.0.1', family: 4 }], onSocket }),
  };
}

/** A guard made of the URL policy alone: what the real session would answer without asking anyone. */
export function policyGuard(blockedOrigins: readonly string[] = []): RequestGuard {
  return async ({ url, reach }) => {
    // A request that says nothing of who made it is a public page's, as in the session's guard.
    const decision = decideUrl({ url, blockedOrigins, reach: reach ?? 'public' });

    return decision.allowed
      ? { allowed: true, url: decision.url, scope: decision.scope }
      : { allowed: false };
  };
}

type Handler = (request: IncomingMessage, response: ServerResponse) => void;

/** Starts a server: `routes` answers by path, anything else is a small page that says so. */
export async function startPageServer(routes: Record<string, Handler> = {}): Promise<PageServer> {
  const hits: string[] = [];
  const server: Server = createServer((request, response) => {
    hits.push(request.url ?? '');

    const handler = routes[(request.url ?? '').split('?')[0] ?? ''];

    if (handler) {
      handler(request, response);

      return;
    }

    response.setHeader('content-type', 'text/html');
    response.end(`<html><head><title>Page</title></head><body>${request.url}</body></html>`);
  });

  const upgrades: string[] = [];
  let connections = 0;

  server.on('connection', () => {
    connections += 1;
  });
  server.on('upgrade', (request, socket) => {
    upgrades.push(request.url ?? '');
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;

  return {
    port,
    hits,
    upgrades,
    connections: () => connections,
    url: (target) => `http://app.example.com:${port}${target}`,
    localUrl: (target) => `http://127.0.0.1:${port}${target}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/**
 * A route that answers with an HTML page. The body may be built when it is asked for, so it can
 * name a server that starts later.
 */
export function html(body: string | (() => string), title = 'start') {
  return (_request: unknown, response: ServerResponse) => {
    response.setHeader('content-type', 'text/html');
    response.end(
      `<html><head><title>${title}</title></head><body>${typeof body === 'function' ? body() : body}</body></html>`,
    );
  };
}

/**
 * Starts a local server and a real headless browser over it before the tests of a file, and
 * closes both after. `routes` is read once the world exists, so a handler may use `world.server`.
 */
export function useRealBrowser(params: {
  executable: string;
  routes?: (world: RealWorld) => Record<string, Handler>;
  guard?: RequestGuard;
  limits?: Partial<DriverLimits>;
  /** The network the browser reaches; every name leads to this machine when none is given. */
  network?: NetworkAccess;
}): RealWorld {
  const state: Partial<{
    server: PageServer;
    browser: DriverBrowser;
    page: DriverPage;
    profileDir: string;
    remove: () => Promise<void>;
  }> = {};
  const problems: unknown[] = [];
  const world: RealWorld = {
    problems,
    get server() {
      return state.server!;
    },
    get browser() {
      return state.browser!;
    },
    get page() {
      return state.page!;
    },
    get profileDir() {
      return state.profileDir!;
    },
  };

  beforeAll(async () => {
    state.server = await startPageServer(params.routes?.(world) ?? {});

    const { launch, remove } = await launchParamsFor({
      executablePath: params.executable,
      guard: params.guard ?? policyGuard(),
      onProblem: (caughtError) => problems.push(caughtError),
    });

    state.remove = remove;
    state.profileDir = launch.profileDir;
    state.browser = await new PlaywrightDriver(params.network ?? loopbackNetwork()).launch({
      ...launch,
      limits: { ...launch.limits, ...params.limits },
    });
    state.page = await state.browser.openPage();
  }, 60_000);

  afterAll(async () => {
    await state.browser?.close({ graceMs: 3000 });
    await state.remove?.();
    await state.server?.close();
  });

  return world;
}

/** What a driver test starts a browser with: a fresh folder, the guard and the bounds it names. */
export async function launchParamsFor(params: {
  executablePath: string;
  guard: RequestGuard;
  onProblem?: (caughtError: unknown) => void;
}): Promise<{ launch: LaunchParams; remove: () => Promise<void> }> {
  const profileDir = await mkdtemp(path.join(tmpdir(), 'sheavly-test-profile-'));

  return {
    remove: () => rm(profileDir, { recursive: true, force: true }),
    launch: {
      profileDir,
      executablePath: params.executablePath,
      guard: params.guard,
      headless: true,
      sandbox: false,
      onProblem: params.onProblem ?? (() => undefined),
      limits: {
        actionTimeoutMs: 8000,
        requestTimeoutMs: 5000,
        maxResponseBytes: 200_000,
        maxPages: 1,
      },
    },
  };
}
