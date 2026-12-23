/**
 * An origin setting holds entries that are not origins. The message names the setting and how
 * many entries were dropped, never an entry: it is user text and may hold anything.
 */
export class InvalidOriginSettingError extends Error {
  constructor(params: { setting: string; rejected: number }) {
    super(
      `${params.rejected} entries of ${params.setting} are not origins (scheme://host[:port]) and are ignored.`,
    );
    this.name = 'InvalidOriginSettingError';
  }
}
