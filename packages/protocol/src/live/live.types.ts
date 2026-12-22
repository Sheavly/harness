import type { z } from 'zod';
import type { liveFrameHeaderSchema } from './live.validator.js';

/** The header of one frame on the live wire. */
export type LiveFrameHeader = z.infer<typeof liveFrameHeaderSchema>;
