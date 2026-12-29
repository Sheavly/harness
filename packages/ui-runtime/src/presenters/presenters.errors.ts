/**
 * An item of a kind the presenters do not know, which `presentItem` refuses so that its guard
 * turns it into the view that says it could not be shown. It never leaves a presenter.
 */
export class UnknownItemKindError extends Error {
  override name = 'UnknownItemKindError';

  constructor() {
    super('the item is not a message, reasoning or tool call item');
  }
}
