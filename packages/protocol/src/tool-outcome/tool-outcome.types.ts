import type { z } from 'zod';
import type { toolOutcomeArtifactSchema } from './tool-outcome.validator.js';

export type ToolOutcomeArtifact = z.infer<typeof toolOutcomeArtifactSchema>;
