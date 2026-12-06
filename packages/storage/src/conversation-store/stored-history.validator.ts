import { z } from 'zod';
import { historyRecordSchema } from '@sheavly/protocol/history/history.validator';
import { readLegacyHistoryRecord } from './old-notice-shape.utils.js';

/**
 * A line of a session's history log, including the notices written before a task snapshot named
 * its kind. It is what a history is read with; what is written is held to `historyRecordSchema`.
 */
export const storedHistoryRecordSchema = z.preprocess(readLegacyHistoryRecord, historyRecordSchema);
