// A node's id is the protocol's form, minted by the node registry from `NodeIds`, which builds its
// text with `nodeIdTextFor`. An id built by hand (a literal, a template, a concatenation, or a call
// that makes text: `randomUUID()`, `String(n)`, `.toString()`, `.concat()`, `.join()`,
// `.padStart()`) is a second definition that drifts from the counter and can take the name of a
// channel a stored conversation holds. An id that is only parsed (a channel name from a request, a
// value read off the wire, `params.get('node')`, `raw.trim()`) is a name and not a new id, and so is
// one `nodeIdTextFor` made. A cast, `!`, `satisfies` or an optional chain around the argument, up to
// two of them (`x as unknown as string`), does not hide it.
//
// Not covered: a value built in a variable first, a conditional or logical expression around a
// built value, more than two wrappers, a schema reached by another name (an aliased import) or
// through `.array()` or `.pipe`, and a helper that builds the text elsewhere. A cast of the built
// value to the id type itself (`x as NodeId`) is `harness/no-brand-cast`'s. Exempt, by path: tests and fakes
// (`__tests__/`, any `testing/` folder, `*.test.*`, `*.fake.ts`), which choose a node's id to set a
// case up. A syntax selector alone cannot say that, since a fake may sit in a `testing/` folder
// below `src/`, or in `packages/testing`, whose files are not below one.

import { isTestOrFake } from '../test-paths.utils.js';
import { relativePath } from './relative-path.utils.js';

const MESSAGE =
  'Do not build a node id by hand. The node registry mints it from `NodeIds` (`next(kind)`, `packages/runtime/src/nodes/node-ids.service.ts`), and the form is the protocol’s: `nodeIdTextFor` builds its text and `counterOfNodeId` reads it back (`@sheavly/protocol/node/node-id.utils`). To accept a node id you were given (a channel name, an id off the wire), parse that value with `nodeIdSchema` as it is.';

const FAKE = /\.fake\.ts$/;

/** A call of the node id schema's parse, in any of its forms. */
const PARSE_CALL =
  "CallExpression[callee.object.name='nodeIdSchema'][callee.property.name=/^(safeParse|parse|safeParseAsync|parseAsync)$/]";

/** What makes text: a literal, a template, a concatenation, or a call known to build a string. */
const BUILT =
  ':matches(Literal, TemplateLiteral, BinaryExpression, CallExpression[callee.name=/^(randomUUID|String)$/], CallExpression[callee.property.name=/^(randomUUID|toString|concat|join|padStart)$/])';

/** What wraps a value without changing it: a cast, `!`, `satisfies`, or an optional chain's own node. */
const WRAPPER =
  ':matches(TSAsExpression, TSNonNullExpression, TSSatisfiesExpression, ChainExpression)';

/** The argument itself, or under one wrapper, or two (`x as unknown as string`). */
const ARGUMENT_FORMS = [
  `${PARSE_CALL} > ${BUILT}`,
  `${PARSE_CALL} > ${WRAPPER} > ${BUILT}`,
  `${PARSE_CALL} > ${WRAPPER} > ${WRAPPER} > ${BUILT}`,
].join(', ');

export const noAdhocNodeId = {
  meta: { type: 'problem', schema: [], messages: { built: MESSAGE } },
  create(context) {
    const file = relativePath(context);

    if (isTestOrFake(file) || FAKE.test(file)) return {};

    return { [ARGUMENT_FORMS]: (node) => context.report({ node, messageId: 'built' }) };
  },
};
