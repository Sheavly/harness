import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import type { Child } from '@sheavly/ui/builders/builders.types';
import type { ViewHeader } from '@sheavly/protocol/views/views.types';
import type { Item } from '@sheavly/protocol/item/item.types';
import type { TreeView } from '@sheavly/protocol/tree/tree.types';

/**
 * A view a presenter made: owned by the harness, its root already through `normaliseView`, so it
 * holds core components only and parses with the wire's view schema. A UI that draws views draws
 * it like an extension's; an app puts it where its `surface` says.
 */
export type PresentedView = Pick<ViewHeader, 'owner' | 'key' | 'surface'> & {
  title?: string;
  anchor?: { node: NodeId };
  root: ViewComponent;
};

/**
 * What an approval view shows of the request, and whether it showed all of it. `complete` is false
 * when the command, a concern or a kept grant was cut or left out: the user did not see the whole
 * of what they would agree to, so nothing that runs or grants it may be offered.
 */
export type ApprovalDetails = { parts: Child[]; complete: boolean };

/** What a presenter needs of the conversation beyond the item: which node a tool call is. */
export type ToolCallPlace = {
  /**
   * The command node the call started, found by the caller in the tree (the node whose
   * `spawnedBy` is the call). A call that launched a task names its node itself, so this is for
   * a foreground command.
   */
  node?: NodeId;
};

/** One node of the tree channel's view. */
export type TaskTreeNode = TreeView['nodes'][number];

/** One tool call item of an agent's channel. */
export type CompletedToolCall = Extract<Item, { kind: 'tool_call' }>;

/** A tool call that has started: what its `item_started` says, before any result. */
export type RunningToolCall = Pick<CompletedToolCall, 'id' | 'name' | 'description'>;

/** One message item of an agent's channel. */
export type MessageItem = Extract<Item, { kind: 'message' }>;

/**
 * Untrusted text made safe to draw and bounded: what is shown, how many characters of the whole
 * it holds, whether it was cut, and how many characters were shown as their code point.
 */
export type ShownText = {
  text: string;
  whole: number;
  cut: boolean;
  escaped: number;
};
