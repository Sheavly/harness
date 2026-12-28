import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import { HARNESS_ACTIONS } from '../action/harness-actions.constants.js';
import { parseHarnessCall } from '../action/harness-actions.validator.js';
import { componentsOf } from './presented-view.fake.js';

/** The modules a presenter may import, by what they are: a pattern each, and why. */
const ALLOWED_IMPORTS: readonly { pattern: RegExp; typeOnly: boolean }[] = [
  // The presenters' own files, which are pure by the same check.
  { pattern: /^\.\/[a-z-]+\.(?:utils|constants|types|errors)\.js$/, typeOnly: false },
  // The name of an action of the closed table, as a type.
  { pattern: /^\.\.\/action\/action\.types\.js$/, typeOnly: true },
  // The public builders and the normalisation of `@sheavly/ui`.
  { pattern: /^@sheavly\/ui\/builders\/builders\.(?:utils|types)$/, typeOnly: false },
  { pattern: /^@sheavly\/ui\/authoring\/authoring\.types$/, typeOnly: true },
  { pattern: /^@sheavly\/ui\/normalise\/normalise\.utils$/, typeOnly: false },
  // The protocol's types: what a presenter reads, never what it validates or sends.
  { pattern: /^@sheavly\/protocol\/[a-z-]+\/[a-z-]+\.types$/, typeOnly: true },
];

/** What a presenter's source must not hold: I/O, the clock, randomness, dynamic code and loading. */
const FORBIDDEN_USES: readonly { pattern: RegExp; what: string }[] = [
  { pattern: /\bimport\s*\(/, what: 'a dynamic import' },
  { pattern: /\brequire\s*\(/, what: 'require' },
  { pattern: /\bfetch\s*\(/, what: 'fetch' },
  { pattern: /\bprocess\./, what: 'process' },
  { pattern: /\bconsole\./, what: 'console' },
  { pattern: /\bDate\b|\bnow\s*\(/, what: 'the clock' },
  { pattern: /\bMath\.random\b/, what: 'randomness' },
  { pattern: /\b(?:setTimeout|setInterval)\s*\(/, what: 'a timer' },
  { pattern: /\b(?:eval|Function)\s*\(/, what: 'dynamic code' },
];

/** One import or re-export of a source: what it names and whether it is `import type`. */
function importsOf(source: string): { specifier: string; typeOnly: boolean }[] {
  const found: { specifier: string; typeOnly: boolean }[] = [];
  const statements = /\b(?:import|export)\s+(type\s+)?(?:[^;'"]*?\s*from\s*)?'([^']+)'/gs;

  for (const match of source.matchAll(statements)) {
    found.push({ specifier: match[2] ?? '', typeOnly: match[1] !== undefined });
  }

  return found;
}

/**
 * What is wrong with the sources of the presenters: an import that is not a public builder, the
 * normalisation, a protocol type, the closed table's name or a sibling presenter file, a value
 * import where only a type is allowed, and any use of I/O, the clock, randomness or dynamic code.
 * One line for each, naming the file; empty when the sources hold to it. It reads the source
 * text, so a specifier built at run time stays with review.
 */
export function presenterSourceProblems(files: readonly { name: string; source: string }[]) {
  return files.flatMap(({ name, source }) => [
    ...importsOf(source).flatMap(({ specifier, typeOnly }) => {
      const allowed = ALLOWED_IMPORTS.find(({ pattern }) => pattern.test(specifier));

      if (allowed === undefined) return [`${name} imports ${specifier}, which a presenter may not`];

      return allowed.typeOnly && !typeOnly
        ? [`${name} imports ${specifier} as a value, and only its types are allowed`]
        : [];
    }),
    ...FORBIDDEN_USES.filter(({ pattern }) => pattern.test(source)).map(
      ({ what }) => `${name} uses ${what}`,
    ),
  ]);
}

/** One action a view names, with the values a user would send it: what the closed table reads. */
type NamedAction = { component: string; name: string; payload: unknown; values: unknown };

/** The actions of every button, form and choice of a view; a form is given a value for each text field. */
export function actionsOf(root: ViewComponent): NamedAction[] {
  const buttons = componentsOf({ root, type: 'button' }).map(({ id, action }) => ({
    component: id,
    name: action.name,
    payload: action.payload,
    values: undefined,
  }));
  const forms = componentsOf({ root, type: 'form' }).map(({ id, submit, fields }) => ({
    component: id,
    name: submit.action.name,
    payload: submit.action.payload,
    values: Object.fromEntries(fields.map(({ name }) => [name, 'typed by the user'])),
  }));
  const choices = componentsOf({ root, type: 'choice' }).map(({ id, action }) => ({
    component: id,
    name: action.name,
    payload: action.payload,
    values: { selected: ['one'] },
  }));

  return [...buttons, ...forms, ...choices];
}

/**
 * What is wrong with the actions a presented view emits: a name outside the closed harness table,
 * or arguments the table's entry does not take (a payload with an extra key, a value where none is
 * taken). Empty when every action is one the table reads. The names are those the table lists, so a
 * name a presenter adds without adding it to the table fails here.
 */
export function presenterActionProblems(root: ViewComponent): string[] {
  return actionsOf(root).flatMap(({ component, name, payload, values }) => {
    if (!(HARNESS_ACTIONS as readonly string[]).includes(name)) {
      return [`${component} names ${name}, which is not in the closed harness table`];
    }

    return parseHarnessCall({ name, payload, values }) === undefined
      ? [`${component} sends ${name} with arguments the table does not take`]
      : [];
  });
}
