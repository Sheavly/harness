import type {
  ClickOptions,
  ConsoleEntry,
  DeviceSpec,
  DragTarget,
  KeyStroke,
  PagePoint,
  ScrollTarget,
  PageTarget,
  TouchGesture,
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
  readonly clicked: { target: PageTarget; options: ClickOptions }[] = [];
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
  readonly hovered: PageTarget[] = [];
  readonly scrolled: ScrollTarget[] = [];
  readonly dragged: { from: PageTarget; to: DragTarget }[] = [];
  readonly wheeled: { at: PagePoint | null; dx: number; dy: number }[] = [];
  readonly paths: (readonly PagePoint[])[] = [];
  readonly strokes: KeyStroke[] = [];
  readonly gestures: TouchGesture[] = [];
  readonly pressed: string[] = [];
  readonly selected: { ref: string; choice: { value: string } | { label: string } }[] = [];
  /** The moves through history that were asked for, in order. */
  readonly moves: string[] = [];
  /** What the console holds; a read empties it. */
  consoleEntries: ConsoleEntry[] = [];
  consoleDropped = 0;
  /** Every size the page area was set to, in order. */
  readonly resized: DeviceSpec[] = [];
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

  async type(params: { ref: string; text: string; submit: boolean }): Promise<PageLocation> {
    this.failIfScripted();
    this.typed.push({ ref: params.ref, text: params.text, submit: params.submit });

    return this.where;
  }

  /** One scripted action: it fails as scripted, or is recorded, and the page stays where it is. */
  private act<T>(record: T[], entry: T): PageLocation {
    this.failIfScripted();
    record.push(entry);

    return this.where;
  }

  async click(params: { target: PageTarget; options: ClickOptions }): Promise<PageLocation> {
    return this.act(this.clicked, { target: params.target, options: params.options });
  }

  async hover(params: { target: PageTarget }): Promise<PageLocation> {
    return this.act(this.hovered, params.target);
  }

  async scroll(params: { target: ScrollTarget }): Promise<PageLocation> {
    return this.act(this.scrolled, params.target);
  }

  async drag(params: { from: PageTarget; to: DragTarget }): Promise<PageLocation> {
    return this.act(this.dragged, { from: params.from, to: params.to });
  }

  async wheel(params: { at: PagePoint | null; dx: number; dy: number }): Promise<PageLocation> {
    return this.act(this.wheeled, { at: params.at, dx: params.dx, dy: params.dy });
  }

  async path(params: { points: readonly PagePoint[] }): Promise<PageLocation> {
    return this.act(this.paths, params.points);
  }

  async press(params: { key: string }): Promise<PageLocation> {
    return this.act(this.pressed, params.key);
  }

  async key(params: { stroke: KeyStroke }): Promise<PageLocation> {
    return this.act(this.strokes, params.stroke);
  }

  async touch(params: { gesture: TouchGesture }): Promise<PageLocation> {
    return this.act(this.gestures, params.gesture);
  }

  async select(params: {
    ref: string;
    choice: { value: string } | { label: string };
  }): Promise<PageLocation> {
    return this.act(this.selected, { ref: params.ref, choice: params.choice });
  }

  async history(params: { move: 'back' | 'forward' | 'reload' }): Promise<PageLocation> {
    return this.act(this.moves, params.move);
  }

  async resize(params: { device: DeviceSpec }): Promise<void> {
    this.act(this.resized, params.device);
  }

  async takeConsole(): Promise<{ entries: ConsoleEntry[]; dropped: number }> {
    const taken = { entries: this.consoleEntries, dropped: this.consoleDropped };

    this.consoleEntries = [];
    this.consoleDropped = 0;

    return taken;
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
  /** When set, a launch waits for it, so a test can end a session while its browser starts. */
  holdLaunch: Promise<void> | undefined;

  async launch(params: LaunchParams): Promise<DriverBrowser> {
    await this.holdLaunch;

    if (this.failure) {
      throw this.failure;
    }

    const browser = new FakeBrowser(params);

    this.browsers.push(browser);

    return browser;
  }
}
