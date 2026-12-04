import { quotedName } from '../emit/quoted-name.utils.js';
import type { UndeclaredUse } from '../extension/extension.types.js';

/**
 * A `sheavly.json` cannot be used: the file is missing, is not JSON, or does not follow the
 * schema (an unknown key, a wrong type). Names the file and lists every problem found.
 */
export class ExtensionManifestError extends Error {
  override name = 'ExtensionManifestError';
  /** The manifest file as it was given, for the message. */
  readonly file: string;

  constructor(params: { file: string; problem: string; cause?: unknown }) {
    super(`Extension manifest ${params.file}: ${params.problem}`, { cause: params.cause });
    this.file = params.file;
  }
}

/**
 * An extension's `grants` name something the host cannot honour: a grant no service it supplies
 * offers (often a typo), or one whose service the extension does not read. Names the extension
 * and the grant; the activation fails, like an undeclared tool.
 */
export class ExtensionGrantError extends Error {
  override name = 'ExtensionGrantError';
  readonly extension: string;
  readonly grant: string;

  constructor(params: { extension: string; grant: string; problem: string }) {
    const { extension, grant, problem } = params;

    super(`Extension ${extension} asks for the grant ${quotedName(grant)}: ${problem}.`);
    this.extension = extension;
    this.grant = grant;
  }
}

/**
 * An extension's `sheavly.json` lists an action in `serves.actions` that its `activate` did not
 * contribute, so a UI would be offered an action nothing answers. Names the extension and the
 * action; the fix is a contribution (`defineAction`) or removing the entry.
 */
export class ExtensionUnservedError extends Error {
  override name = 'ExtensionUnservedError';
  readonly extension: string;
  readonly action: string;

  constructor(params: { extension: string; action: string }) {
    const { extension, action } = params;

    super(
      `Extension ${extension} declares the action ${quotedName(action)} in serves.actions, but its activate did not return it in actions: contribute it, or remove it from the manifest.`,
    );
    this.extension = extension;
    this.action = action;
  }
}

/**
 * An extension did something its manifest does not declare: it read or provided a service, or
 * contributed a tool, hook or work kind, that `sheavly.json` does not list. Names the extension,
 * what it did and the name, so the manifest or the code can be fixed.
 */
export class ExtensionUndeclaredError extends Error {
  override name = 'ExtensionUndeclaredError';
  readonly extension: string;
  readonly use: UndeclaredUse;
  readonly undeclared: string;

  constructor(params: {
    extension: string;
    use: UndeclaredUse;
    undeclared: string;
    /** The manifest field to add it to, for the message. */
    declareIn: string;
  }) {
    const { extension, use, undeclared, declareIn } = params;

    super(
      `Extension ${extension} uses ${use} ${quotedName(undeclared)}, which its sheavly.json does not declare: add it to ${declareIn}.`,
    );
    this.extension = extension;
    this.use = use;
    this.undeclared = undeclared;
  }
}
