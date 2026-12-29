/** A scripted model endpoint a test starts (`startWebModel`). */
export type WebModel = {
  /** The base URL a profile's model is given. */
  baseUrl: string;
  /** What each request held in its `input`, as text, in the order they came. */
  requests: () => string[];
  close: () => Promise<void>;
};
