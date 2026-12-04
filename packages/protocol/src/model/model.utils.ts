import type { Model, ModelFile } from './model.types.js';

/**
 * Splits the file's identity and pricing metadata from the adapter's own definition, so no
 * hosting backend receives envelope fields as configuration.
 */
export function toModel(file: ModelFile): Model {
  const { id, name, adapter, pricing, identity, contextWindow, native, ...definition } = file;

  return {
    id,
    name,
    adapter,
    definition,
    ...(pricing && { pricing }),
    ...(identity && { identity }),
    ...(contextWindow && { contextWindow }),
    ...(native && { native }),
  };
}

/**
 * A model as its file holds it: the inverse of `toModel`. The envelope comes last, so a
 * definition can't overwrite the model's own id, name or adapter, or supply optional metadata.
 */
export function toModelFile(model: Model): ModelFile {
  const {
    identity: _identity,
    pricing: _pricing,
    contextWindow: _contextWindow,
    native: _native,
    ...definition
  } = model.definition;

  return {
    ...definition,
    id: model.id,
    name: model.name,
    adapter: model.adapter,
    ...(model.pricing && { pricing: model.pricing }),
    ...(model.identity && { identity: model.identity }),
    ...(model.contextWindow && { contextWindow: model.contextWindow }),
    ...(model.native && { native: model.native }),
  };
}

/**
 * What a UI calls a context size: "k" for thousands below a million ("40k", "300k") and "M" from
 * a million up ("1M", "1.05M"). A size that is not a whole number of thousands keeps its exact
 * count ("40,001 tokens"), so a size is never shown as something it isn't.
 */
export function contextWindowLabel(size: number): string {
  if (size % 1000 !== 0) return `${size.toLocaleString('en-US')} tokens`;

  if (size >= 1_000_000) return `${String(size / 1_000_000)}M`;

  return `${String(size / 1000)}k`;
}

/**
 * Whether `stem` (a model file's name without `.json`) is the id its file says it has. A file
 * that was copied or renamed by hand has an id that isn't its name; serving it would let two
 * files claim one model, so it is refused.
 */
export function fileIsNamedForItsId(params: { stem: string; file: ModelFile }): boolean {
  return params.file.id === params.stem;
}
