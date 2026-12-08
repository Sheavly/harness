import type { ToolOutcomeArtifact } from './tool-outcome.types.js';
import { toolOutcomeArtifactSchema } from './tool-outcome.validator.js';

/**
 * The first valid outcome among a result's artifacts, or `undefined`. Anything that is not an
 * array, an artifact of another kind and one of this kind with a bad body are skipped, whatever
 * plain data they hold: it never throws on the JSON a tool result or a stored event holds. An
 * object with a throwing getter, or a Proxy, can make it throw. A UI trusts an outcome only as far
 * as the tool that returned it (any tool, extensions included, can return one), and `outputRef`
 * is a hint to compare with the result text, never an id to fetch by.
 */
export function readToolOutcome(artifacts: unknown): ToolOutcomeArtifact | undefined {
  if (!Array.isArray(artifacts)) return undefined;

  for (const artifact of artifacts as unknown[]) {
    const parsed = toolOutcomeArtifactSchema.safeParse(artifact);

    if (parsed.success) return parsed.data;
  }

  return undefined;
}
