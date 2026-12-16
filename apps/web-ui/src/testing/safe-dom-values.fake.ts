import {
  AUTOCOMPLETE_VALUES,
  BOOLEAN_ATTRIBUTES,
  BUTTON_TYPES,
  CLASS_TOKEN_PATTERN,
  DECIMAL_NUMBER_ATTRIBUTES,
  DECIMAL_NUMBER_PATTERN,
  DIR_VALUES,
  INPUT_TYPES,
  INPUTMODE_VALUES,
  LANG_PATTERN,
  REL_TOKENS,
  ROLE_ELEMENTS,
  SCOPE_VALUES,
  TARGET_VALUES,
  TOKEN_ATTRIBUTES,
  TOKEN_LIST_ATTRIBUTES,
  TOKEN_PATTERN,
  WHOLE_NUMBER_ATTRIBUTES,
  WHOLE_NUMBER_PATTERN,
} from './safe-dom.constants.js';

/** One attribute of one element, as a rule sees it. */
type Subject = { element: Element; name: string; value: string };

/** The words of a list-valued attribute. */
export function wordsOf(value: string): string[] {
  return value.split(/\s+/u).filter((word) => word !== '');
}

/** The elements a user can already focus: `tabindex="0"` on them adds nothing and is allowed. */
const FOCUSABLE = ['a', 'button', 'input', 'select', 'textarea'];

/** Why an `id`, a `name`, a `for`, a `headers`, an ARIA reference or a `class` is refused: it is not a token the catalogue derived. */
function tokenProblem({ name, value }: Subject): string | undefined {
  const words = wordsOf(value);

  if (TOKEN_ATTRIBUTES.includes(name)) {
    return TOKEN_PATTERN.test(value) ? undefined : 'it is not a catalogue token (v-...)';
  }

  if (TOKEN_LIST_ATTRIBUTES.includes(name)) {
    const tokens = words.length > 0 && words.every((word) => TOKEN_PATTERN.test(word));

    return tokens ? undefined : 'it is not a list of catalogue tokens (v-...)';
  }

  if (name !== 'class') return undefined;

  const tokens = words.every((word) => CLASS_TOKEN_PATTERN.test(word));

  return tokens ? undefined : 'a class is not a catalogue token (sw-...)';
}

/** Why a `role`, a `dir` or a `lang` is refused. */
function meaningProblem({ element, name, value }: Subject): string | undefined {
  const tag = element.localName.toLowerCase();

  if (name === 'role') {
    const role = Object.entries(ROLE_ELEMENTS).find(([known]) => known === value);

    return role?.[1].includes(tag) ? undefined : `the role ${value} is not allowed on <${tag}>`;
  }

  if (name === 'dir') return DIR_VALUES.includes(value) ? undefined : 'dir is ltr, rtl or auto';

  return name === 'lang' && !LANG_PATTERN.test(value) ? 'it is not a language tag' : undefined;
}

/** Why the kind of a control (`type`, `autocomplete`) is refused. */
function kindProblem({ element, name, value }: Subject): string | undefined {
  const tag = element.localName.toLowerCase();
  const kinds = { button: BUTTON_TYPES, input: INPUT_TYPES };

  if (name === 'autocomplete') {
    return AUTOCOMPLETE_VALUES.includes(value) ? undefined : 'autocomplete may only be off';
  }

  if (name !== 'type') return undefined;

  const allowed = Object.entries(kinds).find(([known]) => known === tag)?.[1];

  return allowed?.includes(value) ? undefined : `the type ${value} is not allowed on <${tag}>`;
}

/** Why a link's `target` or `rel`, or a `tabindex` of 0, is refused. */
function reachProblem({ element, name, value }: Subject): string | undefined {
  const tag = element.localName.toLowerCase();
  const scrolls = tag === 'pre' || (tag === 'div' && element.getAttribute('role') === 'region');

  if (name === 'target') {
    return tag === 'a' && TARGET_VALUES.includes(value)
      ? undefined
      : 'target is _blank on an anchor';
  }

  if (name === 'rel') {
    const known = tag === 'a' && wordsOf(value).every((word) => REL_TOKENS.includes(word));

    return known ? undefined : `rel holds only ${REL_TOKENS.join(', ')} on an anchor`;
  }

  if (name !== 'tabindex' || value !== '0') return undefined;

  return FOCUSABLE.includes(tag) || scrolls
    ? undefined
    : 'tabindex 0 is for what is focusable or scrolls';
}

/** Why a number, a flag or a small set of words is refused. */
function typedProblem({ element, name, value }: Subject): string | undefined {
  const sets = [
    ['scope', SCOPE_VALUES],
    ['inputmode', INPUTMODE_VALUES],
    ['decoding', ['async']],
  ];
  const set = sets.find(([known]) => known === name)?.[1];
  const decimal =
    DECIMAL_NUMBER_ATTRIBUTES.includes(name) ||
    (name === 'value' && element.localName === 'progress');

  if (Array.isArray(set)) {
    return set.includes(value) ? undefined : `${name} is one of ${set.join(', ')}`;
  }

  if (WHOLE_NUMBER_ATTRIBUTES.includes(name)) {
    return WHOLE_NUMBER_PATTERN.test(value) ? undefined : 'it is not a whole number';
  }

  if (decimal) return DECIMAL_NUMBER_PATTERN.test(value) ? undefined : 'it is not a number';

  if (!BOOLEAN_ATTRIBUTES.includes(name)) return undefined;

  return value === '' || value === name ? undefined : `${name} is a flag: empty or ${name}`;
}

/**
 * Why the VALUE of an attribute the allow-list lets through is refused, or nothing when it is
 * fine: a token for every `id`, `name`, `for`, `headers` and ARIA reference, a catalogue class, a
 * role the element may have, a direction, a language, `autocomplete` off, the types of a button or
 * an input, `target` and `rel`, a `tabindex` of -1 or 0 where it means something, and numbers and
 * flags that are numbers and flags. Free text (`title`, `alt`, `placeholder`, `value`, `data-*`,
 * the other `aria-*`) has no rule here: the hidden-character check covers it. An empty value has
 * none either: it names nothing to clobber, and React writes one first (`name=""`, then the name).
 */
export function valueProblem(subject: Subject): string | undefined {
  if (subject.value === '') return undefined;

  return (
    tokenProblem(subject) ??
    meaningProblem(subject) ??
    kindProblem(subject) ??
    reachProblem(subject) ??
    typedProblem(subject)
  );
}
