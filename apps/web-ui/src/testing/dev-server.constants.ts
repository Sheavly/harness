/** The constant a WebSocket server appends to the client's key to make its accept value (RFC 6455). */
export const WEBSOCKET_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/** A handshake key as a browser sends it: 16 bytes in base64. */
export const WEBSOCKET_KEY = 'dGhlIHNhbXBsZSBub25jZQ==';

/** What the head of a handshake is when the server neither answered nor hung up in time. */
export const KEPT_OPEN_MARKER = 'THE SERVER KEPT THE CONNECTION OPEN';

/** How long a test waits for a refused handshake to be dropped, or for an echo to come back. */
export const SOCKET_WAIT_MS = 2_000;
