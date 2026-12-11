import type { ModelId } from '@sheavly/protocol/model/model.types';
import type { ModelChoice } from '@sheavly/protocol/server/server.types';

/**
 * The names of the models a conversation can use, by id: what a card and the status line of a
 * follower say instead of an id. It is filled from the conversation's details, and an id it does
 * not know has no name, so a screen says nothing rather than show an id.
 */
export class ModelNames {
  #names = new Map<ModelId, string>();

  /** Replaces what it knows with `choices`, as the conversation's details list them. */
  fill(choices: readonly Pick<ModelChoice, 'id' | 'name'>[]): void {
    this.#names = new Map(choices.map(({ id, name }) => [id, name]));
  }

  /** The name of the model `id`, or none for one the conversation does not list. */
  nameOf(id: ModelId | undefined): string | undefined {
    return id === undefined ? undefined : this.#names.get(id);
  }
}
