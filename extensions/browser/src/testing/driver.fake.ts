import type {
  BrowserDriver,
  DriverBrowser,
  DriverPage,
  LaunchParams,
  PageLocation,
  RequestKind,
} from '../driver/browser-driver.types.js';
import { PageActionError } from '../driver/driver.errors.js';

/** A page that goes where the guard lets it, and records where it went and what it asked for. */
export class FakePage implements DriverPage {
  readonly visited: string[] = [];
  readonly requested: string[] = [];
  closedCount = 0;
  private where: PageLocation = { url: 'about:blank', title: '' };

  constructor(private readonly params: LaunchParams) {}

  async goto(params: { url: string }): Promise<PageLocation> {
    const verdict = await this.params.guard({ url: params.url, kind: 'navigation' });

    if (!verdict.allowed) {
      throw new PageActionError('blocked');
    }

    this.visited.push(verdict.url);
    this.where = { url: verdict.url, title: 'A page' };

    return this.where;
  }

  /** The page asks for something it shows (an image, a script, a fetch); true when it was sent. */
  async request(params: { url: string; kind?: RequestKind }): Promise<boolean> {
    const verdict = await this.params.guard({
      url: params.url,
      kind: params.kind ?? 'subresource',
    });

    if (verdict.allowed) {
      this.requested.push(verdict.url);
    }

    return verdict.allowed;
  }

  async text(params: { maxBytes: number }): Promise<string> {
    return 'page text'.slice(0, params.maxBytes);
  }

  async location(): Promise<PageLocation> {
    return this.where;
  }

  async close(): Promise<void> {
    this.closedCount += 1;
  }
}

/** A running browser that ends when it is closed or when a test makes it crash. */
export class FakeBrowser implements DriverBrowser {
  readonly processId = 4242;
  readonly page: FakePage;
  readonly closed: Promise<void>;
  closeCalls: number[] = [];
  private end: () => void = () => undefined;

  constructor(readonly params: LaunchParams) {
    this.page = new FakePage(params);
    this.closed = new Promise((resolve) => {
      this.end = resolve;
    });
  }

  pageCount(): number {
    return 1;
  }

  async openPage(): Promise<DriverPage> {
    return this.page;
  }

  /** The browser dies by itself, as when it crashes or its window is closed. */
  crash(): void {
    this.end();
  }

  async close(params: { graceMs: number }): Promise<void> {
    this.closeCalls.push(params.graceMs);
    this.end();
  }
}

/** A driver that starts fake browsers, or fails the way a missing browser does. */
export class FakeDriver implements BrowserDriver {
  readonly browsers: FakeBrowser[] = [];
  failure: Error | undefined;

  async launch(params: LaunchParams): Promise<DriverBrowser> {
    if (this.failure) {
      throw this.failure;
    }

    const browser = new FakeBrowser(params);

    this.browsers.push(browser);

    return browser;
  }
}
