import type { UploadFile } from '@sheavly/client/client/client.types';
import type {
  AttachmentInput,
  StoredAttachment,
} from '@sheavly/protocol/attachment/attachment.types';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import type { MessageId } from '@sheavly/protocol/message/message.types';
import { modelIdSchema } from '@sheavly/protocol/model/model.validator';
import type { ModelEffort, ModelId } from '@sheavly/protocol/model/model.types';
import type { PromptSent } from '@sheavly/protocol/node-command/node-command.types';
import type { ModelChoice } from '@sheavly/protocol/server/server.types';
import type { ChatItem } from '../../transcript/transcript.types.js';
import type { ClipboardReader } from '../../clipboard/clipboard-reader.service.js';
import { Renderer } from '../../render/render.service.js';
import type { Look, RunningTool } from '../../render/render.types.js';
import { ChatSession } from '../chat-session.service.js';
import type { ChatConversation, RunState, TurnOutcome, ViewsPanels } from '../chat.types.js';
import type { NodeTitles } from '../node-titles.service.js';
import { feedItems, messageIdOf } from './feed-items.fake.js';
import { lineChatDetails } from './line-chat.fake.js';
import { queuedAnswer, startedAnswer } from './prompt-answers.fake.js';

export const FAST = modelIdSchema.parse('4b1f9a52-3c5e-4a77-9d64-0e2b7f1c8a31');
export const DEEP = modelIdSchema.parse('9d2c7e10-6a4b-4f38-b1e5-5c0a8d3f2b72');
const FAST_CHOICE: ModelChoice = { id: FAST, name: 'Fast', adapter: 'openai', model: 'gpt-fast' };
const MODELS: ModelChoice[] = [
  FAST_CHOICE,
  { id: DEEP, name: 'Deep', adapter: 'openai', model: 'gpt-deep' },
];

/** Test-only: the backend's answer to a line, started at once or queued, with the id it took. */
export function lineAnswer(params: {
  status: 'started' | 'queued';
  messageId: MessageId;
  queued?: string[];
}): PromptSent {
  const { status, messageId, queued = [] } = params;

  return { ...(status === 'started' ? startedAnswer(queued) : queuedAnswer(queued)), messageId };
}

/**
 * Test-only: a conversation as the chat reaches it, recording what it was asked. Each submit takes
 * the next message id (`ids`, in the order sent) and is answered by `answer` (the backend started
 * it, by default); `skills` are the skills it has.
 */
export function fakeChatConversation(
  params: {
    skills?: string[];
    answer?: (line: { text: string; messageId: MessageId }) => Promise<PromptSent>;
    /** The media types each model takes natively (`[]`: sees no file); none listed: not reported. */
    native?: Partial<Record<ModelId, string[]>>;
    /** What the backend answers an upload with, given the signal that cancels it; it keeps every file by default. */
    upload?: (file: UploadFile, signal?: AbortSignal) => Promise<StoredAttachment>;
  } = {},
) {
  const native = params.native ?? {};
  const submitted: string[] = [];
  /** The files uploaded, in the order sent. */
  const uploaded: UploadFile[] = [];
  /** The attachments each submit carried, in the order sent. */
  const files: AttachmentInput[][] = [];
  const ids: MessageId[] = [];
  const queuesSet: string[][] = [];
  let stops = 0;
  let model = FAST;
  const efforts = new Map<string, ModelEffort>();
  const answer =
    params.answer ??
    (({ messageId }) => Promise.resolve(lineAnswer({ status: 'started', messageId })));
  const conversation: ChatConversation = {
    submit: (text, attachments) => {
      const messageId = messageIdOf(ids.length + 1);

      submitted.push(text);
      files.push([...(attachments ?? [])]);
      ids.push(messageId);

      return answer({ text, messageId });
    },
    upload: ({ file, signal }) => {
      uploaded.push(file);

      return (params.upload ?? keptUpload)(file, signal);
    },
    stop: () => {
      stops += 1;

      return Promise.resolve();
    },
    setQueue: (queued) => {
      queuesSet.push([...queued]);

      return Promise.resolve();
    },
    skills: () =>
      Promise.resolve(
        (params.skills ?? []).map((name) => ({
          name,
          description: '',
          manualOnly: false,
          scope: 'project' as const,
        })),
      ),
    details: () =>
      Promise.resolve({
        ...lineChatDetails,
        model: {
          ...(MODELS.find((choice) => choice.id === model) ?? FAST_CHOICE),
          effort: efforts.get(model) ?? 'medium',
          ...(native[model] && { native: native[model] }),
        },
        models: MODELS,
      }),
    useModel: (id, effort) => {
      if (!MODELS.some((choice) => choice.id === id)) return Promise.resolve(false);
      model = id;
      if (effort) efforts.set(id, effort);

      return Promise.resolve(true);
    },
  };

  return {
    conversation,
    submitted,
    files,
    uploaded,
    ids,
    queuesSet,
    stops: () => stops,
    model: () => model,
  };
}

/** Test-only: the record a backend answers for a file it keeps. */
function keptUpload(file: UploadFile): Promise<StoredAttachment> {
  return Promise.resolve({
    attachment: attachmentRefSchema.parse(crypto.randomUUID()),
    mediaType: file.mediaType,
    name: file.name ?? 'file',
    bytes: file.bytes.byteLength,
  });
}

/**
 * Test-only: a chat on `conversation` (a fake one by default), with every callback a UI gets
 * recorded in order, as `told`, and everything it wrote, in the plain log's look unless `look`
 * says another. `items` builds what the feed hands it.
 */
export function recordingChat(
  params: {
    fake?: ReturnType<typeof fakeChatConversation>;
    look?: Look;
    cwd?: string;
    /** What `/paste` reads, and the time it names an image by. */
    clipboard?: ClipboardReader;
    now?: () => number;
    /** Keeps the title of each card the chat draws. */
    nodeTitles?: NodeTitles;
    /** What `/views` lists and draws. */
    panels?: ViewsPanels;
  } = {},
) {
  const fake = params.fake ?? fakeChatConversation();
  const written: string[] = [];
  const told: string[] = [];
  const queues: (readonly string[])[] = [];
  const runStates: RunState[] = [];
  const thinking: boolean[] = [];
  const tools: string[][] = [];
  const renderer = new Renderer((out) => written.push(out), params.look);
  const session = new ChatSession({
    conversation: fake.conversation,
    renderer,
    write: (out) => written.push(out),
    ...(params.cwd && { cwd: params.cwd }),
    ...(params.nodeTitles && { nodeTitles: params.nodeTitles }),
    ...(params.panels && { panels: params.panels }),
    attachments: {
      ...(params.clipboard && { clipboard: params.clipboard }),
      ...(params.now && { now: params.now }),
    },
    onQueue: (queue) => queues.push(queue),
    onBusy: (busy) => told.push(busy ? 'busy' : 'ready'),
    onSend: (text) => told.push(`send ${text}`),
    onTurnEnd: (outcome: TurnOutcome) => told.push(`end ${outcome}`),
    onReplyComplete: () => told.push('reply'),
    onRunState: (state) => runStates.push(state),
    onThinking: (value) => thinking.push(value),
    onTools: (running: readonly RunningTool[]) =>
      tools.push(running.map(({ description }) => description)),
    onExit: (how) => told.push(`leave ${how}`),
  });

  return {
    session,
    renderer,
    fake,
    items: feedItems(),
    told,
    queues,
    runStates,
    thinking,
    tools,
    output: () => written.join(''),
  };
}

/** Test-only: hears each item, in order. */
export function hearAll(params: { session: ChatSession; items: ChatItem[] }): void {
  for (const item of params.items) params.session.hear(item);
}

/** Test-only: lets the chat's pending requests answer. */
export const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
