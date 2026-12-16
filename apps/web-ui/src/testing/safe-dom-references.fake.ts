import { TOKEN_LIST_ATTRIBUTES } from './safe-dom.constants.js';
import { wordsOf } from './safe-dom-values.fake.js';

/** What a `<label for>` may point at: the elements a label can label (an input that is hidden is not one). */
const LABELABLE = ['input', 'select', 'textarea', 'button', 'progress', 'output', 'meter'];

function tagOf(element: Element): string {
  return `<${element.localName.toLowerCase()}>`;
}

/** Whether a `for` may name `target`. */
function isLabelable(target: Element): boolean {
  const tag = target.localName.toLowerCase();

  if (!LABELABLE.includes(tag)) return false;

  return !(tag === 'input' && target.getAttribute('type')?.toLowerCase() === 'hidden');
}

/** What is wrong with one element's references, among the elements of its own tree root, by id. */
function ownReferenceProblems(params: { element: Element; byId: Map<string, Element> }): string[] {
  const { element, byId } = params;
  const lists = TOKEN_LIST_ATTRIBUTES.flatMap((name) =>
    wordsOf(element.getAttribute(name) ?? '').map((word) => ({ name, word })),
  );
  const labelled = wordsOf(element.getAttribute('for') ?? '').map((word) => ({
    name: 'for',
    word,
  }));

  return [...lists, ...labelled].flatMap(({ name, word }) => {
    const target = byId.get(word);

    if (target === undefined) {
      return [`${name} reference "${word}" on ${tagOf(element)} does not resolve`];
    }

    if (name === 'for' && !isLabelable(target)) {
      return [
        `for reference "${word}" on ${tagOf(element)} names ${tagOf(target)}, which a label cannot label`,
      ];
    }

    return [];
  });
}

/** The problems of the elements of one tree root: ids that repeat, and references that point nowhere or at the wrong thing. */
function treeProblems(elements: Element[]): string[] {
  const ids = elements.flatMap((element) => element.getAttribute('id') ?? []);
  const duplicated = [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
  const byId = new Map(
    elements.flatMap((element) => {
      const id = element.getAttribute('id');

      return id === null ? [] : [[id, element] as const];
    }),
  );

  return [
    ...duplicated.map((id) => `duplicate id "${id}"`),
    ...elements.flatMap((element) => ownReferenceProblems({ element, byId })),
  ];
}

/**
 * Duplicated ids, and references (`for`, `headers`, `aria-labelledby`...) to an id nothing has or
 * (for a `for`) to something a label cannot label, among `nodes`. An id belongs to its own tree
 * root, the document or one shadow root, so a reference is resolved WITHIN its root and the same
 * id in two shadow roots is legal.
 */
export function referenceProblems(nodes: Node[]): string[] {
  const elements = nodes.filter((node) => node instanceof Element);
  const roots = [...new Set(elements.map((element) => element.getRootNode()))];

  return roots.flatMap((root) =>
    treeProblems(elements.filter((element) => element.getRootNode() === root)),
  );
}
