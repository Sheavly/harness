/**
 * The error codes that mean a file was refused, each its own case a UI handles differently: the
 * request is too big (send less), no type takes the file, the bytes are not what they claim to be,
 * the conversation holds as much as it may. A failing disk is `storage_failed`, as for any route.
 */
export const ATTACHMENT_REFUSAL_CODES = [
  'payload_too_large',
  'unsupported_type',
  'invalid_attachment',
  'quota_exceeded',
] as const;
