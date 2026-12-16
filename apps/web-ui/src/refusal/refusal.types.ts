/** Every answer the gateway makes up itself, by what went wrong. */
export type FixedAnswerName =
  /** A check refused the request. */
  | 'forbidden'
  /** The path names nothing the gateway serves or forwards. */
  | 'not_found'
  /** The browser took too long to send its body. */
  | 'request_timeout'
  /** The body is larger than its route allows. */
  | 'payload_too_large'
  /** The backend could not be reached, or answered what the gateway never passes on. */
  | 'backend_unavailable'
  /** The backend did not answer in time. */
  | 'backend_timeout'
  /** The gateway itself failed on one request, in a way no check or limit expected. */
  | 'internal';

/** One fixed answer: its status and its whole body. */
export type FixedAnswer = { status: number; body: string };
