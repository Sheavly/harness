import type { SubAgentScope } from '@sheavly/agents/agents/agents.types';
import type { Provider } from '@sheavly/core/provider/provider.types';
import type {
  ApprovalRequester,
  BackgroundTaskScope,
  ChildSessionScope,
  OutputCapture,
  OutputReader,
  SessionInfoView,
  TaskControl,
} from '@sheavly/extension/run-services/run-services.types';
import type { SessionRef } from '@sheavly/protocol/session/session.types';
import type { AttachedSource } from '@sheavly/client/attach/attach.types';
import type { LiveFrame } from '@sheavly/protocol/subscription/subscription.types';
import type { openBackendRun } from './backend-run.fake.js';

/**
 * Test-only: what a channel reader heard, in the order it arrived: an entry of the tree channel or
 * of a node's channel, or what an item says as it happens (which no channel stores).
 */
export type Heard = { kind: 'entry'; entry: AttachedSource } | { kind: 'live'; frame: LiveFrame };

/** Test-only: a conversation followed through its tree channel and the channel of every node. */
export type ChannelReader = {
  /** Everything heard so far, in arrival order. */
  heard: readonly Heard[];
  /** The `index`th thing heard: resolves when it arrives, rejects when the reader failed or stopped. */
  at: (index: number) => Promise<Heard>;
  /** Leaves every channel; what waits on `at` is rejected. */
  stop: () => void;
};

/** Test-only: the scoped services a scope probe extension was given when the run activated it. */
export type ProbeScopes = {
  info: SessionInfoView;
  child: ChildSessionScope;
  tasks: BackgroundTaskScope;
  control: TaskControl;
  approvals: ApprovalRequester;
  model: Provider;
  main: SessionRef;
  reader: OutputReader | undefined;
  capture: OutputCapture | undefined;
  /** The `sub-agents` scope, held only by a probe made with `subAgents`. */
  sharing: SubAgentScope | undefined;
};

/** Test-only: the backend run `openBackendRun` resolves to. */
export type OpenedRun = Awaited<ReturnType<typeof openBackendRun>>;

/** Test-only: a request to a test API, as a client sends it (the token is added for it). */
export type TestRequest = { method?: string; body?: unknown; headers?: Record<string, string> };

/** Test-only: what happened to the body reads of the uploads `watchUploadReads` watches. */
export type UploadReads = {
  /** How many reads have been asked for (the upload had its turn in the reader stage). */
  started: number;
  /** How each read that has ended ended, in order: `read` with its bytes, `failed` otherwise. */
  outcomes: ('read' | 'failed')[];
};

/** Test-only: what `damageHistory` does to a history log. */
export type HistoryDamage = 'malformed_record' | 'not_json' | 'seq_gap' | 'long_line' | 'emptied';

/** Test-only: anything a request helper can send a request through: a test backend's `call`. */
export type TestCaller = {
  call: (path: string, init?: { method?: string; body?: unknown }) => Promise<Response> | Response;
};
