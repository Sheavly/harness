/** Why one file of a tool result could not be kept, in terms that name no path and no store. */
export type AttachmentRefusal =
  | { reason: 'quota_exceeded' }
  | { reason: 'unsupported_type'; accepted: readonly string[] }
  | { reason: 'invalid_attachment' }
  | { reason: 'image_too_large'; maxSide: number }
  | { reason: 'unavailable' };
