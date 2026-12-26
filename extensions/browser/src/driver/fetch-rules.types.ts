/**
 * What a request is, as far as the route shows it. The route shows the `Origin` the browser would
 * send (present for a request in CORS mode that is cross-origin or not a GET), the cookies it would
 * send (so its credentials mode, SameSite and Secure rules are already applied) and the kind of
 * resource. It does not show the credentials mode, the redirect mode or the fetch mode itself.
 */
export type FetchContext = {
  /** The origin of the document that made the request: the `Origin` header when there is one. */
  documentOrigin: string;
  /** The request is in CORS mode: a response of another origin is read only when it allows it. */
  cors: boolean;
  /** The cookies the browser itself sent with the first request, as it wrote them. */
  cookie: string | undefined;
};
