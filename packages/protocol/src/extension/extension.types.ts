import type { z } from 'zod';
import type { jsonValueSchema } from './extension.validator.js';

/** Any JSON value: what an extension's `data` holds once its own schema checked it. */
export type JsonValue = z.infer<typeof jsonValueSchema>;
