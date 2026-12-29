/** What a test finds on the page by its role and accessible name. */
export type PageControl = { role: string; name: string | RegExp };

/**
 * One mounted page as a person drives it, with no DOM type in its signatures: the launcher's
 * test holds no DOM library, so it says what to do and reads words back.
 */
export type PageDriver = {
  /** Presses the control and waits for what it does. */
  click: (target: PageControl) => Promise<void>;
  /** Types into the prompt box once it takes a prompt; `{Enter}` in the text sends it. */
  say: (text: string) => Promise<void>;
  /** Waits until `text` is on this page (and only in what this mount drew). */
  see: (text: string | RegExp) => Promise<void>;
  /** Whether `text` is on this page now. */
  shows: (text: string | RegExp) => boolean;
  /** Everything one region of this page says, as text. */
  textOf: (region: string) => string;
  /** Waits until a region exists and holds `text`. */
  seeIn: (params: { region: string; text: string | RegExp }) => Promise<void>;
  /** Whether a control exists on this page. */
  has: (target: PageControl) => boolean;
  /** Waits until a control no longer exists on this page. */
  waitUntilGone: (target: PageControl) => Promise<void>;
  /** Leaves the page, as a closed tab does. */
  unmount: () => void;
};
