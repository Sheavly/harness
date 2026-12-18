import type { AttachmentRef } from '@sheavly/protocol/attachment/attachment.types';
import type { SubscribeFrame } from '@sheavly/protocol/subscription/subscription.types';
import type { Mounted } from '@sheavly/ui-runtime/conformance/conformance.types';
import type { LoadedFile } from '../images/images.types.js';

/** One connection a fake server was asked for: what it follows, the way to feed it, and whether the client let go. */
export type ScriptedConnection = {
  channel: string;
  from: string;
  /** Sends a frame, or fails the connection with an error as a lost network does. */
  push: (item: SubscribeFrame | Error) => void;
  /** Ends the stream as a server does when a channel is over. */
  end: () => void;
  aborted: boolean;
};

/** A drawn view a test acts on: `interact` performs a gesture on its controls, `sent` is what reached the action port. */
export type ActedView = Mounted & Required<Pick<Mounted, 'interact' | 'sent'>>;

/** The kinds of file `bytesOfKind` makes the beginning of: the image types, and a RIFF file that is not WebP. */
export type FileKind = 'png' | 'jpeg' | 'gif87' | 'gif89' | 'webp' | 'riffWave';

/** An image the loader was asked for: which, the signal that aborts it, and how a test answers it or makes it fail. */
export type LoaderCall = {
  attachment: AttachmentRef;
  signal: AbortSignal;
  answer: (file: LoadedFile) => void;
  fail: () => void;
};

/** What the browser's object URLs did in a test: each blob an address was made for, each address revoked, and which are live. */
export type ObjectUrlLog = {
  created: { url: string; blob: Blob }[];
  revoked: string[];
  live: () => string[];
};

/** A request or an upgrade the fake dev server got, as it arrived. */
export type DevServerSeen = {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  rawHeaders: string[];
};

/** What a browser's `fetch` sent to the gateway and what came back, for a test that scans both. */
export type BrowserExchange = {
  url: string;
  method: string;
  headers: Headers;
  status: number;
  responseHeaders: Headers;
  responseBody: string;
};

/** One request the page made, in the order it made them. */
export type ShellCall = {
  url: URL;
  method: string;
  headers: Headers;
  body: string | undefined;
  credentials: RequestCredentials | undefined;
  redirect: RequestRedirect | undefined;
};
