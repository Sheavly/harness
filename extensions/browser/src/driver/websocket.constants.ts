/** The most WebSockets one browser has open through the relay; the next is closed at once. */
export const MAX_RELAYED_SOCKETS = 16;

/** The largest message, in bytes, that the relay passes either way; a larger one closes the socket. */
export const MAX_SOCKET_MESSAGE_BYTES = 1024 * 1024;

/** The most messages the page may send before the connection to the server is open. */
export const MAX_QUEUED_MESSAGES = 64;

/** The most bytes the relay lets wait to be sent to the server (queued, or not yet written). */
export const MAX_SOCKET_BACKLOG_BYTES = 4 * 1024 * 1024;

/** How long a closed socket may wait for the server to answer the close before its connection is destroyed. */
export const SOCKET_CLOSE_GRACE_MS = 1000;

/**
 * The most bytes the server may send a page before the page has said it took them: past it the
 * connection is not read (the server is held back by TCP, so nothing piles up here) until the
 * page has, so what waits to be taken is at most one batch of this, however slow the page is.
 */
export const SOCKET_ACK_BYTES = 4 * 1024 * 1024;

/** How long a page may take to say it has taken a batch before its socket is closed: a page that stalls. */
export const SOCKET_STALL_MS = 10_000;

/** The close codes: a page may never be told one it cannot be sent, and these are what the relay says. */
export const SOCKET_CLOSE_NORMAL = 1000;
export const SOCKET_CLOSE_REFUSED = 1008;
export const SOCKET_CLOSE_TOO_BIG = 1009;
export const SOCKET_CLOSE_FAILED = 1011;
export const SOCKET_CLOSE_BUSY = 1013;

/** Close codes that only describe a state and are never sent in a close frame. */
export const SOCKET_CLOSE_UNSENDABLE: readonly number[] = [1005, 1006, 1015];
