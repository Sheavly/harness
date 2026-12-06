import type { z } from 'zod';
import type {
  promptRefusedSchema,
  promptStartedSchema,
  queueChangedSchema,
} from './queue.validator.js';

/** A line joined the queue, or a client replaced the lines, dropping some by their ids. */
export type QueueChanged = z.infer<typeof queueChangedSchema>;

/** A queued line started, with the message id it was accepted with. */
export type PromptStarted = z.infer<typeof promptStartedSchema>;

/** A queued line left the queue without starting, with the message id it was accepted with. */
export type PromptRefused = z.infer<typeof promptRefusedSchema>;
