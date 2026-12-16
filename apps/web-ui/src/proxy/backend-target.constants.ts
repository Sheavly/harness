/** The only host names a backend may have: this machine. */
export const LOOPBACK_HOST_NAMES: readonly string[] = ['127.0.0.1', 'localhost', '[::1]'];

/** The only scheme: the backend and the gateway share a machine, so there is no TLS to speak of. */
export const BACKEND_PROTOCOL = 'http:';

/** The port of an `http` URL that names none. */
export const DEFAULT_BACKEND_PORT = 80;

/** The message when the backend is not one the gateway may send the token to. It names no value. */
export const BACKEND_NOT_LOCAL_MESSAGE =
  'The web UI talks only to a backend on this machine: an http URL on 127.0.0.1, localhost or [::1], with no credentials, and a token.';

/** What the target shows when printed or serialised: it names neither the URL nor the token. */
export const BACKEND_TARGET_DESCRIPTION = 'BackendTarget';
