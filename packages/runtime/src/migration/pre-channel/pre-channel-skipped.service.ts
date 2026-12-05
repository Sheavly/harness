import { MAX_SKIPPED_LABELS, OTHER_SKIPPED_LABEL } from './pre-channel.constants.js';

/**
 * The entries a stream's reader left out, counted by the label it names each by (an event type, a
 * schema identifier, never conversation text). At most `MAX_SKIPPED_LABELS` labels are kept, the
 * `(other)` one included: a label met after that, and any `(other)` the reader sends, is counted
 * as `(other)`, so a damaged stream cannot grow the report.
 */
export class SkippedEntryTally {
  readonly #byLabel = new Map<string, number>();
  #other = 0;
  #total = 0;

  /** How many entries were noted. */
  get total(): number {
    return this.#total;
  }

  /** Counts one skipped entry under `label`. */
  note(label: string): void {
    this.#total += 1;

    const known = this.#byLabel.get(label);

    if (known !== undefined) {
      this.#byLabel.set(label, known + 1);
    } else if (label !== OTHER_SKIPPED_LABEL && this.#byLabel.size < MAX_SKIPPED_LABELS - 1) {
      this.#byLabel.set(label, 1);
    } else {
      this.#other += 1;
    }
  }

  /** The count of each label, `(other)` last when there is one. */
  counts(): Readonly<Record<string, number>> {
    const entries = [...this.#byLabel];

    if (this.#other > 0) entries.push([OTHER_SKIPPED_LABEL, this.#other]);

    return Object.fromEntries(entries);
  }
}
