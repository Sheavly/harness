/**
 * A listener of the presence registry kept changing presence in its own callback, round after
 * round, past what one change may cost (`MAX_PRESENCE_ROUNDS`): the registry stopped telling the
 * listeners that were behind and went on with the state as it stands. Told to the reporter of each
 * listener it stopped, never thrown: the change that began the rounds had completed.
 */
export class PresenceRoundsExceededError extends Error {
  override name = 'PresenceRoundsExceededError';
  readonly rounds: number;

  constructor(params: { rounds: number }) {
    super(
      `A presence listener kept changing presence: stopped telling it after ${String(params.rounds)} rounds`,
    );
    this.rounds = params.rounds;
  }
}
