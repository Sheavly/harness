import type { SessionId } from '@sheavly/protocol/session/session.types';
import { MAX_QUOTED_NODE_KIND_CHARS } from '../run-services/run-services.constants.js';

/**
 * A scope method was called without something it must have, such as the session a task control
 * call is about: left out, it would read as every session of the run.
 */
export class ScopeArgumentError extends Error {
  override name = 'ScopeArgumentError';
}

/**
 * An approval request named a tool its extension does not contribute: with `approval:as-tool`,
 * an extension may only ask as a tool it contributes. A request made while `activate` runs, before
 * its contributions are checked, is refused too.
 */
export class ApprovalToolNotContributedError extends Error {
  override name = 'ApprovalToolNotContributedError';
  readonly extension: string;
  readonly tool: string;

  constructor(params: { extension: string; tool: string }) {
    const { extension, tool } = params;

    super(
      `Extension "${extension}" cannot ask for approval as "${tool}": it is not a tool the extension contributes (a request made during activate is refused too)`,
    );
    this.extension = extension;
    this.tool = tool;
  }
}

/**
 * Work named a node kind its extension did not contribute: starting a node of a kind needs a node
 * kind and a work kind of that name in the extension's own contributions. A kind another extension
 * contributed, a built-in kind, one the manifest only declares, a malformed name, and any start
 * during `activate` or after the extension stopped, are all refused with this error.
 */
export class NodeKindNotContributedError extends Error {
  override name = 'NodeKindNotContributedError';
  readonly extension: string;
  /** What the extension named, as the message quotes it: a string cut short and escaped, else its type. */
  readonly quotedNodeKind: string;

  constructor(params: { extension: string; nodeKind: unknown }) {
    const { extension, nodeKind } = params;
    // The value is the extension's own, so it is never stringified whole or held: a huge string, a
    // bigint or an object with a throwing `toJSON` must not change what this error says or throws.
    const quoted =
      typeof nodeKind === 'string'
        ? JSON.stringify(nodeKind.slice(0, MAX_QUOTED_NODE_KIND_CHARS))
        : `of type ${typeof nodeKind}`;

    super(
      `Extension "${extension}" cannot start a node of kind ${quoted}: it must contribute that name both as a node kind and as a work kind, and be active`,
    );
    this.extension = extension;
    this.quotedNodeKind = quoted;
  }
}

/**
 * An extension set a field on its node that the node cannot take, and the node keeps what it had:
 * a title or status that is not one line of plain text within the cap (a newline, a control or
 * format character, only blank, or too long); a `data`, `text` or title that together would not
 * fit an entry of the tree channel; or a `data` or `text` for a node whose kind the extension no
 * longer contributes. The message names the extension, the field and the problem, which the caller
 * words from limits and issue codes and never from the value.
 */
export class NodeFieldInvalidError extends Error {
  override name = 'NodeFieldInvalidError';
  readonly extension: string;
  readonly field: 'title' | 'status' | 'data' | 'text';

  constructor(params: {
    extension: string;
    field: 'title' | 'status' | 'data' | 'text';
    problem: string;
  }) {
    const { extension, field, problem } = params;

    super(`Extension "${extension}" cannot set the ${field} of its node: ${problem}`);
    this.extension = extension;
    this.field = field;
  }
}

/**
 * A sub-agent cannot be started: a scope already holds the most it may (`MAX_SCOPE_CHILDREN`
 * sub-agents not yet released, a limit that keeps one extension from filling the nodes the whole
 * conversation shares) or the conversation holds the most nodes it may (`MAX_TREE_NODES`), and the
 * host could close none of the starter's idle sub-agents to make room. The text is fixed, so the
 * model that reads it is told what to do and nothing written by a model or a user.
 */
export class ScopeLimitError extends Error {
  override name = 'ScopeLimitError';
  readonly limit: number;

  constructor(params: { limit: number; what: string }) {
    super(
      `No room to start another sub-agent: the limit of ${String(params.limit)} ${params.what} is reached and none of the ones you started can be closed now. Close one first (control with action close; only an idle one whose report has arrived can be closed), or wait for one to finish.`,
    );
    this.limit = params.limit;
  }
}

/** `runChild` was called for a child whose run has not returned yet: one loop per session. */
export class ChildRunningError extends Error {
  override name = 'ChildRunningError';
  readonly sessionId: SessionId;

  constructor(params: { sessionId: SessionId }) {
    super(`Session ${params.sessionId} is already running; wait for its run to end`);
    this.sessionId = params.sessionId;
  }
}
