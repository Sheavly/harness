import type { z } from 'zod';
import type { historyPageQuerySchema, historyPageSchema } from './history-page.validator.js';

/** A request for the page of entries just before a cursor on one channel. */
export type HistoryPageQuery = z.infer<typeof historyPageQuerySchema>;

/** A page of earlier entries of a channel, oldest first. */
export type HistoryPage = z.infer<typeof historyPageSchema>;
