import { DateTime } from 'luxon';
import { EXTENSIONS_BY_MEDIA_TYPE } from './clipboard.constants.js';

/**
 * The name a clipboard image is staged under: the moment it was pasted (`at`, epoch milliseconds)
 * in the person's own time, to the millisecond so two pastes get two names
 * (`clipboard-20260312-153045-123.png`), with the extension its type has.
 */
export function clipboardImageName(params: { mediaType: string; at: number }): string {
  const { mediaType, at } = params;
  const stamp = DateTime.fromMillis(at).toFormat('yyyyLLdd-HHmmss-SSS');

  return `clipboard-${stamp}.${EXTENSIONS_BY_MEDIA_TYPE[mediaType] ?? 'bin'}`;
}
