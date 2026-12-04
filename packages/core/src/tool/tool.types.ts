import type { z } from 'zod';
import type { ToolArtifact } from '@sheavly/protocol/event/event.types';
import type { InlineAttachment } from '@sheavly/protocol/attachment/attachment.types';
import type { ToolMessage } from '@sheavly/protocol/message/message.types';
import type { CallId } from '@sheavly/protocol/message/message.types';
import type { SessionRef } from '@sheavly/protocol/session/session.types';

/** What a tool returns for a UI beside its text; never kept in history, never sent to the model. */
export type ToolArtifacts = { artifacts?: readonly ToolArtifact[] | undefined };

/** The files a tool returned, with their bytes in them: not yet in the store, so not yet kept. */
export type ToolAttachments = { attachments?: readonly InlineAttachment[] | undefined };

/**
 * What `execute` returns: text for the model, plus the files it can read (a screenshot, a
 * spreadsheet) and any artifacts for the UI. `runTool` checks their shape; the attachment type
 * for each media type checks the bytes when the loop stores them, and a file it refuses fails the
 * call.
 */
export type ToolOutput = string | ({ content: string } & ToolAttachments & ToolArtifacts);

/**
 * What `runTool` returns: the history message without its attachments, the files the tool
 * returned (with their bytes), and its artifacts. Only the loop can store the files and put their
 * references on the message, since only it knows the conversation's store and attachment types;
 * until then nothing keeps them.
 */
export type ToolRunResult = Omit<ToolMessage, 'attachments'> & ToolAttachments & ToolArtifacts;

/** About the call being executed; most tools don't need it. */
export type ToolContext = {
  callId: CallId;
  /** The model's plain-language description of this call. */
  description: string;
  /** The session making the call (when the loop runs it): sub-agent tools start children of it. */
  session?: SessionRef | undefined;
};

/** What a tool's `execute` receives. */
export type ToolExecution<TInput> = {
  input: TInput;
  signal: AbortSignal;
  context: ToolContext;
};

/** Tool inputs are always objects (function-calling APIs require it). */
export type Tool<TSchema extends z.ZodObject = z.ZodObject> = {
  name: string;
  description: string;
  inputSchema: TSchema;
  execute: (params: ToolExecution<z.infer<TSchema>>) => Promise<ToolOutput>;
};
