import type { AgentCard, Look } from './render.types.js';
import { MAX_NODE_STATUS_CHARS, MAX_NODE_TITLE_CHARS } from '@sheavly/protocol/node/node.constants';
import type { ModelNames } from './model-names.service.js';
import { MAX_CARD_MODEL_CHARS } from './render.constants.js';
import { modelLine } from './render.utils.js';

/**
 * What a look needs of a sub-agent to draw a row about it: how deep it sits and its escaped title
 * (free text), its id (not text a backend chooses freely: the client's schema holds the ids to
 * a letters-and-digits form before an item exists) and, when `names` knows the model it runs on,
 * that model's name as one escaped line, cut short. A model it does not know is left out.
 */
export function cardFields(params: { agent: AgentCard['agent']; names?: ModelNames | undefined }) {
  const { agent, names } = params;
  const name = names?.nameOf(agent.modelId);

  return {
    indent: '  '.repeat(agent.depth - 1),
    title: modelLine({ text: agent.title, max: MAX_NODE_TITLE_CHARS }),
    id: agent.id,
    ...(name !== undefined && { model: modelLine({ text: name, max: MAX_CARD_MODEL_CHARS }) }),
  };
}

/**
 * The line a sub-agent's card says, from the transcript feed: where it starts, what it says it is
 * doing, and how it ended (its last run's outcome when it has one, which keeps what the node's
 * state folds together: `interrupted`, `max_turns`). Indented by how deep it sits.
 */
export function cardLine(params: {
  look: Look;
  item: AgentCard;
  names?: ModelNames | undefined;
}): string {
  const { look, item, names } = params;
  const { agent } = item;
  const drawn = cardFields({ agent, names });

  switch (item.change) {
    case 'started':
      return look.subAgentStarted({
        ...drawn,
        depth: agent.depth,
        parent: agent.parent,
        root: agent.root,
      });
    case 'status':
      return look.subAgentStatus({
        ...drawn,
        status: modelLine({ text: agent.status ?? '', max: MAX_NODE_STATUS_CHARS }),
      });
    case 'ended':
      return look.subAgentEnded({ ...drawn, state: agent.outcome ?? agent.state });
  }
}
