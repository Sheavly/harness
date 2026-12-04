import type { z } from 'zod';
import type {
  migrateStoredResponseSchema,
  migrationStatusSchema,
  storedConversationSchema,
} from './store.validator.js';

/** A stored conversation, as the store lists it. */
export type StoredConversation = z.infer<typeof storedConversationSchema>;

/** What the migration of a stored conversation came to. */
export type MigrateStoredResponse = z.infer<typeof migrateStoredResponseSchema>;

/** Whether a stored conversation is being migrated, and how far it is. */
export type MigrationStatus = z.infer<typeof migrationStatusSchema>;
