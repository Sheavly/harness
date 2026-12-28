import type { AuthoredComponent } from '@sheavly/ui/authoring/authoring.types';
import { ui } from '@sheavly/ui/builders/builders.utils';
import { harnessAction } from './harness-action.utils.js';
import {
  MAX_NODE_MESSAGE_FIELD_CHARS,
  MAX_SHOWN_LINE_CHARS,
  MESSAGEABLE_NODE_STATES,
  STOPPABLE_NODE_STATES,
} from './presenters.constants.js';
import type { TaskTreeNode } from './presenters.types.js';
import { shownTitle } from './shown-text.utils.js';

/**
 * The one line of a node: what the node says it is, its kind and where it stands, and what it says
 * it is doing (its status, a model's words, so shown escaped).
 */
function titleOf(node: TaskTreeNode): string {
  const title = shownTitle({ text: node.title, maxChars: MAX_SHOWN_LINE_CHARS });
  const line = `${title} (${node.kind}, ${node.state})`;

  if (node.status === undefined) return line;

  return `${line}: ${shownTitle({ text: node.status, maxChars: MAX_SHOWN_LINE_CHARS })}`;
}

/** The buttons of a node's section: stop it while it runs. */
function stopActions(params: { node: TaskTreeNode; position: number }) {
  const { node, position } = params;

  if (!(STOPPABLE_NODE_STATES as readonly string[]).includes(node.state)) return [];

  return [
    ui.button({
      id: `cancel-${String(position)}`,
      label: 'Cancel',
      style: 'subtle',
      action: harnessAction({ name: 'cancel-node', payload: { node: node.id } }),
    }),
  ];
}

/**
 * A form to write to an agent that runs or waits, behind a section that starts closed so a tree of
 * agents stays one line each: the node is fixed in the payload, only the text is typed. Only an
 * agent takes a message, and only while it runs or waits; a node that ended takes none.
 */
function messageForm(params: { node: TaskTreeNode; position: number }): AuthoredComponent[] {
  const { node, position } = params;
  const open = (MESSAGEABLE_NODE_STATES as readonly string[]).includes(node.state);

  if (node.kind !== 'agent' || !open) return [];

  return [
    ui.section(
      { id: `write-${String(position)}`, title: 'Message', level: 3, collapsible: 'closed' },
      ui.form({
        id: `message-${String(position)}`,
        fields: [
          {
            kind: 'text',
            name: 'text',
            label: 'Message',
            required: true,
            maxLength: MAX_NODE_MESSAGE_FIELD_CHARS,
          },
        ],
        submit: {
          label: 'Send',
          action: harnessAction({ name: 'message-node', payload: { node: node.id } }),
        },
      }),
    ),
  ];
}

/**
 * One node as a section of one line: its title, kind, state and status, the button that stops it
 * while it runs, a closed section to write to an agent, and its children as nested sections.
 */
export function nodeSection(params: {
  node: TaskTreeNode;
  position: number;
  children: readonly AuthoredComponent[];
}): AuthoredComponent {
  const { node, position, children } = params;
  const actions = stopActions({ node, position });

  return ui.section(
    { title: titleOf(node), level: 3, ...(actions.length > 0 && { actions }) },
    ...messageForm({ node, position }),
    ...children,
  );
}
