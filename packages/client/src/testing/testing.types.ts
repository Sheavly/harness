import type { InstanceId } from '@sheavly/protocol/handshake/handshake.types';
import type { ServerErrorCode } from '@sheavly/protocol/server/server.types';
import type {
  SubscribeFrame,
  SubscribeRequest,
} from '@sheavly/protocol/subscription/subscription.types';
import type { createClient } from '../client/client.helper.js';
import type {
  AnswerOf,
  DownloadedFile,
  DownloadRoute,
  EmptyRoute,
  FramesRoute,
  ItemOf,
  JsonRoute,
  StreamRoute,
  UploadRoute,
} from '../client/client.types.js';
import type { FollowedFrame } from '../live/live.types.js';

/** Test-only: one request a recording `fetch` received, whole, for a test to look through. */
export type SentRequest = {
  url: string;
  method: string;
  headers: [string, string][];
  body: string;
};

/** Test-only: a real local HTTP server standing where the Sheavly server should be. */
export type Impostor = {
  url: string;
  /** How many requests reached it. */
  requestCount: () => number;
  close: () => Promise<void>;
};

/** Test-only: how a fake handshake server answers a nonce: a response, or a transport failure. */
export type HandshakeAnswer = (params: { nonce: string }) => Response | Promise<Response>;

/** Test-only: what a fake handshake server is: the token, instance and version it holds. */
export type HandshakeIdentity = {
  token: string;
  instanceId: InstanceId;
  protocolVersion: string;
};

/**
 * Test-only: what one connection sends: its frames in order, an Error where it drops, and a promise
 * where it holds until the test resolves it (so a test acts at a point, not at a microtask count).
 */
export type SentFrames = (SubscribeFrame | Error | Promise<void>)[];

/**
 * Test-only: a backend that answers each subscribe request with the next of its connections, and a
 * client for it; `asked` is what each request asked for, as the contract parses it.
 */
export type ServedSubscription = {
  client: ReturnType<typeof createClient>;
  asked: () => SubscribeRequest[];
};

/**
 * Test-only: what a fake route was called with: its path params and its parsed body. For a route
 * that takes a file, the body is the file as sent: its bytes, its `Content-Type` and its `name` query.
 */
export type FakeCall = { params: Record<string, string>; body: unknown };

/** Test-only: the file a fake upload route received. */
export type FakeUpload = { bytes: Uint8Array; mediaType: string; name: string | undefined };

/** Test-only: a refusal a fake route answers with, as a backend would. */
export type FakeRefusal = { refuse: { status: number; code: ServerErrorCode; message?: string } };

type Answer<T> = T | FakeRefusal | Promise<T | FakeRefusal>;

/** Test-only: how a fake answers each route it knows; one it doesn't know answers `not_found`. */
export type FakeHandlers = Partial<{
  [N in JsonRoute]: (call: FakeCall) => Answer<AnswerOf<N>>;
}> &
  Partial<Record<EmptyRoute, (call: FakeCall) => Answer<undefined>>> &
  Partial<{
    [N in UploadRoute]: (call: FakeCall & { body: FakeUpload }) => Answer<AnswerOf<N>>;
  }> &
  Partial<Record<DownloadRoute, (call: FakeCall) => Answer<DownloadedFile>>> &
  Partial<
    Record<
      FramesRoute,
      (
        call: FakeCall,
      ) =>
        | AsyncIterable<FollowedFrame>
        | FakeRefusal
        | Promise<AsyncIterable<FollowedFrame> | FakeRefusal>
    >
  > &
  Partial<{
    [N in StreamRoute]: (
      call: FakeCall,
    ) => AsyncIterable<ItemOf<N>> | FakeRefusal | Promise<AsyncIterable<ItemOf<N>> | FakeRefusal>;
  }>;
