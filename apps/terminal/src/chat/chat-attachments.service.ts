import { RefusedError } from '@sheavly/client/errors/client.errors';
import type { ModelId } from '@sheavly/protocol/model/model.types';
import type { ModelInUse } from '@sheavly/protocol/server/server.types';
import {
  detachedLine,
  refusedLine,
  stagedLine,
  stagedList,
  unseenImagesWarning,
} from '../attachments/attachment-messages.utils.js';
import { unseenImageNames } from '../attachments/model-sees.utils.js';
import type { StagedFile } from '../attachments/attachments.types.js';
import { StagedAttachments } from '../attachments/staged-attachments.service.js';
import type { ChatConversation } from './chat.types.js';

/**
 * The chat's staged files and what it says about them (`/attach`, `/attachments`, `/detach`).
 * Staging never blocks: a file the model in use cannot see (an image to a text-only model) is
 * still staged and sent, and the user is told once per file when it is staged, and again when a
 * switch lands on a model that cannot see what is staged. What the model sees is read from the
 * details each time, so it is the model in use now; a server that does not say is not warned about.
 */
export class ChatAttachments {
  readonly #staged = new StagedAttachments();
  readonly #conversation: Pick<ChatConversation, 'details'>;
  readonly #cwd: string;
  /** The model the user was last warned about, so landing on it again says nothing twice. */
  #warnedModel: ModelId | undefined;

  constructor(params: { conversation: Pick<ChatConversation, 'details'>; cwd: string }) {
    this.#conversation = params.conversation;
    this.#cwd = params.cwd;
  }

  /** What the next message carries. */
  get inputs() {
    return this.#staged.inputs;
  }

  /** The next message was sent with them: nothing stays staged. */
  clearSent(): void {
    this.#staged.detach();
  }

  /** Stages each path; the lines to print: each file staged or refused, and one warning at most. */
  async attach(paths: readonly string[]): Promise<string> {
    const outcomes = await this.#staged.stage({ cwd: this.#cwd, paths });
    const added = outcomes.flatMap((outcome) => (outcome.kind === 'staged' ? [outcome.file] : []));
    const lines = outcomes.map((outcome) =>
      outcome.kind === 'staged' ? stagedLine(outcome.file) : refusedLine(outcome),
    );
    const warning = added.length > 0 ? await this.#warning(added) : undefined;

    return [...lines, ...(warning ? [warning] : [])].join('\n');
  }

  /** What `/attachments` prints. */
  list(): string {
    return stagedList(this.#staged.files);
  }

  /** What `/detach [name]` prints after taking off one file, or every one. */
  detach(name: string | undefined): string {
    return detachedLine({ removed: this.#staged.detach(name), asked: name });
  }

  /**
   * The warning for a model just switched to, when files staged are images it cannot see and the
   * user was not already warned about this model; none otherwise.
   */
  async warnAfterSwitch(): Promise<string | undefined> {
    if (this.#staged.files.length === 0) return undefined;

    const model = await this.#modelInUse();

    if (model === undefined || model.id === this.#warnedModel) return undefined;

    return this.#warn({ files: this.#staged.files, model });
  }

  async #warning(files: readonly StagedFile[]): Promise<string | undefined> {
    const model = await this.#modelInUse();

    return model === undefined ? undefined : this.#warn({ files, model });
  }

  #warn(params: { files: readonly StagedFile[]; model: ModelInUse }): string | undefined {
    const { files, model } = params;
    const names = unseenImageNames({ files, native: model.native });

    this.#warnedModel = names.length > 0 ? model.id : undefined;

    return names.length > 0 ? unseenImagesWarning({ model: model.name, names }) : undefined;
  }

  /** The model in use, or none when the backend refuses to say (a closed conversation). */
  async #modelInUse(): Promise<ModelInUse | undefined> {
    try {
      return (await this.#conversation.details()).model;
    } catch (caughtError) {
      // A refusal means no model to warn about, and the file is staged all the same; a lost
      // connection or a bug is the user's to see, so it is rethrown.
      if (caughtError instanceof RefusedError) return undefined;

      throw caughtError;
    }
  }
}
