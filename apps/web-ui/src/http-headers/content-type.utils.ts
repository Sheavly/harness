import { JSON_MEDIA_TYPE } from './http-headers.constants.js';

/**
 * Whether a `Content-Type` value names JSON, whatever its parameters (`; charset=utf-8`) or case.
 * The one place that judges it, for the code exchange and for every JSON route.
 */
export function isJsonContentType(params: { contentType: string }): boolean {
  const [mediaType] = params.contentType.split(';');

  return mediaType?.trim().toLowerCase() === JSON_MEDIA_TYPE;
}
