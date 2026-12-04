/** What a conversation's attachments may hold; tests lower them, since the real ones are large. */
export type AttachmentLimits = { maxBytes: number; maxFiles: number };

/** What the folder holds now: the bytes and the number of complete attachments. */
export type AttachmentUsage = { bytes: number; files: number };
