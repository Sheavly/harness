/** What can be defined wrong, and how the error names it. */
type Definable = 'tool' | 'hook' | 'attachment type' | 'attachment fitter';

/**
 * A tool, hook, attachment type or attachment fitter is defined wrong (`defineTool`, `defineHook`,
 * `AttachmentTypes`, `AttachmentFitters`): a reserved input field, a hook that handles nothing, two
 * attachment types for one media type. Thrown when the definition is made, so it fails at startup,
 * not mid-run.
 */
export class DefinitionError extends Error {
  override name = 'DefinitionError';
  /** What was being defined. */
  readonly definition: Definable;
  /** The tool's, hook's or attachment type's name. */
  readonly defined: string;

  constructor(params: { definition: Definable; defined: string; problem: string }) {
    const { definition, defined, problem } = params;
    const label = definition.charAt(0).toUpperCase() + definition.slice(1);

    super(`${label} ${defined}: ${problem}`);
    this.definition = definition;
    this.defined = defined;
  }
}
