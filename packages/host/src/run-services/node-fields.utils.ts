import { MAX_NODE_STATUS_CHARS, MAX_NODE_TITLE_CHARS } from '@sheavly/protocol/node/node.constants';
import { nodeStatusSchema, nodeTitleSchema } from '@sheavly/protocol/node/node.validator';
import type { ExtensionFields } from '@sheavly/runtime/nodes/nodes.types';
import { NodeFieldInvalidError } from '../errors/scopes.errors.js';

/**
 * `value` as the title or status an extension sets on its node, or a `NodeFieldInvalidError` for
 * anything else: not a string, more than the cap, more than one line, a control or format character,
 * or blank. The error names the field and the schema's issue codes and never the value, so a
 * hostile string cannot reach a log through it. Nothing is made one line for an extension, as
 * it is for an agent's status: a value the extension got wrong is told so.
 */
export function checkedLine(params: {
  extension: string;
  field: 'title' | 'status';
  value: unknown;
}): string {
  const { extension, field, value } = params;
  const isTitle = field === 'title';
  const parsed = (isTitle ? nodeTitleSchema : nodeStatusSchema).safeParse(value);

  if (parsed.success) return parsed.data;

  const max = isTitle ? MAX_NODE_TITLE_CHARS : MAX_NODE_STATUS_CHARS;
  const codes = parsed.error.issues.map((issue) => issue.code);

  throw new NodeFieldInvalidError({
    extension,
    field,
    problem: `it must be a string of one line of plain text, not blank and at most ${String(max)} characters (${codes.join(', ')})`,
  });
}

/**
 * The field of a change that the tree's entry limit refuses, for the error that names it: `data`
 * when the call sets one, else `text`, else the title or status. The combination is what does not
 * fit, so this is the field the caller most plausibly grew.
 */
export function oversizedField(fields: ExtensionFields): 'title' | 'status' | 'data' | 'text' {
  if (fields.data !== undefined) return 'data';

  if (fields.text !== undefined) return 'text';

  return fields.title === undefined ? 'status' : 'title';
}
