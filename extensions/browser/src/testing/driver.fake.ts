import type {
  ConsoleEntry,
  DragTarget,
  ScrollTarget,
  BrowserDriver,
  DriverBrowser,
  DriverPage,
  LaunchParams,
  PageFailure,
  PageLocation,
  RequestKind,
} from '../driver/browser-driver.types.js';
import { PageActionError } from '../driver/driver.errors.js';

/** A page that goes where the guard lets it, and records where it went and what it asked for. */
export class FakePage implements DriverPage {
  readonly visited: string[] = [];
  readonly requested: string[] = [];
  readonly clicked: string[] = [];
  readonly typed: { ref: string; text: string; submit: boolean }[] = [];
  /** What the page shows: a test sets it to a hostile page. */
  content = {
    text: 'page text',
    snapshot: '- heading "A page" [ref=e1]\n- button "Go" [ref=e2]',
    screenshot: new Uint8Array([255, 216, 255, 217]),
  };
  /** When set, the next page actions fail with it. */
  failure: PageFailure | undefined;
  closedCount = 0;
  readonly hovered: string[] = [];
  readonly scrolled: ScrollTarget[] = [];
  readonly dragged: { from: string; to: DragTarget }[] = [];
  readonly pressed: string[] = [];
  readonly selected: { ref: string; choice: { value: string } | { label: string } }[] = [];
  /** The moves through history that were asked for, in order. */
  readonly moves: string[] = [];
  /** What the console holds; a read empties it. */
  consoleEntries: ConsoleEntry[] = [];
  consoleDropped = 0;
  /** Every size the page area was set to, in order. */
  readonly resized: { width: number; height: number }[] = [];
  /** Where the page is; a test may set it to a hostile title or the error page. */
  where: PageLocation = { url: 'about:blank', title: '' };

  constructor(private readonly params: LaunchParams) {}

  async goto(params: { url: string }): Promise<PageLocation> {
    const verdict = await this.params.guard({
      url: params.url,
      kind: 'navigation',
      reach: 'loopback',
      named: true,
    });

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
    this.failIfScripted();

    return this.content.text.slice(0, params.maxBytes);
  }

  async snapshot(params: { maxBytes: number }): Promise<string> {
    this.failIfScripted();

    return this.content.snapshot.slice(0, params.maxBytes);
  }

  async screenshot(params: { maxBytes: number }): Promise<Uint8Array> {
    this.failIfScripted();

    if (this.content.screenshot.byteLength > params.maxBytes) {
      throw new PageActionError('too-large');
    }

    return this.content.screenshot;
  }

  async resize(params: { width: number; height: number }): Promise<void> {
    this.failIfScripted();
    this.resized.push({ width: params.width, height: params.height });
  }

  async hover(params: { ref: string }): Promise<PageLocation> {
    this.failIfScripted();
    this.hovered.push(params.ref);

    return this.where;
  }

  async scroll(params: { target: ScrollTarget }): Promise<PageLocation> {
    this.failIfScripted();
    this.scrolled.push(params.target);

    return this.where;
  }

  async drag(params: { from: string; to: DragTarget }): Promise<PageLocation> {
    this.failIfScripted();
    this.dragged.push({ from: params.from, to: params.to });

    return this.where;
  }

  async press(params: { key: string }): Promise<PageLocation> {
    this.failIfScripted();
    this.pressed.push(params.key);

    return this.where;
  }

  async select(params: {
    ref: string;
    choice: { value: string } | { label: string };
  }): Promise<PageLocation> {
    this.failIfScripted();
    this.selected.push({ ref: params.ref, choice: params.choice });

    return this.where;
  }

  async history(params: { move: 'back' | 'forward' | 'reload' }): Promise<PageLocation> {
    this.failIfScripted();
    this.moves.push(params.move);

    return this.where;
  }

  async takeConsole(): Promise<{ entries: ConsoleEntry[]; dropped: number }> {
    const taken = { entries: this.consoleEntries, dropped: this.consoleDropped };

    this.consoleEntries = [];
    this.consoleDropped = 0;

    return taken;
  }

  async click(params: { ref: string }): Promise<PageLocation> {
    this.failIfScripted();
    this.clicked.push(params.ref);

    return this.where;
  }

  async type(params: { ref: string; text: string; submit: boolean }): Promise<PageLocation> {
    this.failIfScripted();
    this.typed.push({ ref: params.ref, text: params.text, submit: params.submit });

    return this.where;
  }

  private failIfScripted(): void {
    if (this.failure) {
      throw new PageActionError(this.failure);
    }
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
