/**
 * The page's side of a WebSocket the page asked for, as the library gives it: the address and the
 * subprotocols asked for, the messages and the close of the page, and what to send it. The relay
 * is written against this, not against the library.
 */
export type RelayRoute = {
  url: () => string;
  protocols: () => string[];
  send: (message: string | Buffer) => void;
  close: (options?: { code?: number; reason?: string }) => Promise<void>;
  onMessage: (handler: (message: string | Buffer) => void) => void;
  onClose: (handler: (code: number | undefined, reason: string | undefined) => void) => void;
  /**
   * Resolves once the page has taken everything sent to it so far (what is sent runs in the page,
   * in order, so a call that runs after it in the page does not return before it); rejects when
   * the page is gone. The relay stops reading the server until it has resolved.
   */
  flush: () => Promise<void>;
};

/**
 * One relayed socket that is not yet closed for good: what ends it at once (its connection is
 * destroyed, not asked to close). It stays counted until its connection is gone.
 */
export type OpenSocket = {
  owner: object;
  end: () => void;
};
