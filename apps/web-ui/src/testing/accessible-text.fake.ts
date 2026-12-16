/** Elements whose content a user never reads as text. */
const SILENT_TAGS = new Set(['SCRIPT', 'STYLE', 'TEMPLATE']);

/** Whether the user, or a screen reader, skips this element and everything in it. */
function isSkipped(element: Element): boolean {
  return (
    SILENT_TAGS.has(element.tagName.toUpperCase()) ||
    element.hasAttribute('hidden') ||
    element.getAttribute('aria-hidden') === 'true'
  );
}

/** What an element says when it has no text inside it: its ARIA label, or the alt of an image. */
function nameOf(element: Element): string | undefined {
  const label = element.getAttribute('aria-label') ?? undefined;

  if (label !== undefined && label.trim() !== '') return label;

  const alt = element.tagName.toUpperCase() === 'IMG' ? element.getAttribute('alt') : null;

  return alt === null || alt.trim() === '' ? undefined : alt;
}

/** The strings of a node in reading order: text nodes, and a name only where an element drew no text. */
function stringsOf(node: Node): string[] {
  if (node.nodeType === Node.TEXT_NODE) return [node.textContent ?? ''];

  if (!(node instanceof Element) || isSkipped(node)) return [];

  const inside = [...node.childNodes].flatMap(stringsOf);

  if (inside.some((text) => text.trim() !== '')) return inside;

  const name = nameOf(node);

  return name === undefined ? inside : [name];
}

/**
 * What a user would read in `root`, one string per line, in tree order. jsdom has no `innerText`
 * and no layout, so this reads the DOM itself: text nodes, minus anything hidden by an attribute
 * (`hidden`, `aria-hidden`) or that is not content (`script`, `style`, `template`), and the ARIA
 * label or `alt` of an element that holds no text. A `style` attribute is never read: nothing the
 * web UI draws is allowed to carry one.
 */
export function accessibleTextOf(root: Node): string {
  return stringsOf(root).join('\n');
}
