import type { MessageId } from '@sheavly/protocol/message/message.types';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import { ui } from '@sheavly/ui/builders/builders.utils';
import { normaliseView } from '@sheavly/ui/normalise/normalise.utils';
import type { TaskStatus } from '@sheavly/protocol/task/task.types';
import type {
  CompletedToolCall,
  PresentedView,
} from '@sheavly/ui-runtime/presenters/presenters.types';
import {
  KEY_UNSAFE,
  STATUS_SEPARATOR,
  UNSHOWN,
  NOTICE_TEXT,
  NOTICE_TITLE,
  PROMPT_TITLE,
  VIEW_KEY,
} from './conversation.constants.js';
import type { TreeNodeState, NoticeKind } from './conversation.types.js';

/** The part of a key an id makes: lowercase, with anything a key does not hold as `-`. */
function slugOf(id: string): string {
  return id.toLowerCase().replaceAll(KEY_UNSAFE, '-').slice(0, 100);
}

/**
 * A component as a status line can hold it. A `kv` of plain labels and values is one line of text
 * (`label: value · label: value`), and a stack is its parts so fitted; anything else is as it was.
 * The runtime puts a status view on the status line only when its root is text and progress, which
 * the presenters' usage (a `kv`) is not until this has read it: what is said is the presenter's,
 * and only how it is laid out is the page's.
 */
function fittedToLine(component: ViewComponent): ViewComponent {
  if (component.type === 'stack') {
    return { ...component, children: component.children.map(fittedToLine) };
  }

  if (component.type !== 'kv') return component;

  const parts = component.items.map(({ label, value }) =>
    typeof label === 'string' && typeof value === 'string' ? `${label}: ${value}` : undefined,
  );

  if (!parts.every((part) => part !== undefined)) return component;

  return { type: 'text', content: parts.join(STATUS_SEPARATOR) };
}

/** A status view whose figures are laid out as one line, so the runtime draws it on the status bar. */
export function fitToStatusLine(view: PresentedView): PresentedView {
  return { ...view, root: fittedToLine(view.root) };
}

/** The status of a task a node's state says it has: a node that was lost failed, one that is idle has none. */
function taskStatusOf(state: TreeNodeState): TaskStatus | undefined {
  switch (state) {
    case 'running':
    case 'completed':
    case 'failed':
    case 'cancelled':
      return state;
    case 'lost':
      return 'failed';
    case 'idle':
      return undefined;
  }
}

/**
 * A call that launched a task, with the task as it stands: the item says what the task was doing
 * when the call ended (running), and the node of the tree says what it is doing now, so a card
 * does not offer to cancel what has finished.
 */
export function withNodeState(params: {
  item: CompletedToolCall;
  state: TreeNodeState | undefined;
}): CompletedToolCall {
  const { item, state } = params;
  const status = state === undefined ? undefined : taskStatusOf(state);

  if (item.task === undefined || status === undefined || status === item.task.info.status) {
    return item;
  }

  return { ...item, task: { ...item.task, info: { ...item.task.info, status } } };
}

/** A one-line text as the root of a view of the harness, through the host's normalisation. */
function textRoot(params: { content: string; tone?: 'danger' | 'warning' }): ViewComponent {
  const normalised = normaliseView(
    ui.text({ content: params.content, ...(params.tone && { tone: params.tone }) }),
  );

  return normalised.ok ? normalised.view : UNSHOWN;
}

/**
 * What the user sent, as a transcript view of the harness. It is the user's own text and is drawn as
 * text (never markdown); the title says whose it is, since the frame names the harness as owner.
 */
export function presentPrompt(params: { messageId: MessageId; text: string }): PresentedView {
  return {
    owner: { by: 'harness' },
    key: `${VIEW_KEY.prompt}.${slugOf(params.messageId)}`,
    surface: 'transcript',
    title: PROMPT_TITLE,
    root: textRoot({ content: params.text }),
  };
}

/** A notice as a view of the harness on the notification surface, keyed by what it is about. */
export function presentNotice(params: { kind: NoticeKind; about: string }): PresentedView {
  const { kind, about } = params;

  return {
    owner: { by: 'harness' },
    key: `${VIEW_KEY.notice}.${kind}.${slugOf(about)}`,
    surface: 'notification',
    title: NOTICE_TITLE[kind],
    root: textRoot({
      content: NOTICE_TEXT[kind],
      tone: kind === 'storage-failed' ? 'danger' : 'warning',
    }),
  };
}
