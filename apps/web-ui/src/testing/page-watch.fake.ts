import { vi } from 'vitest';
import type { PageBaseline, PageWatch } from './dom-mount.types.js';
import { hiddenCharacterProblem, unsafeAttributeOf, unsafeNodesIn } from './safe-dom.fake.js';

/**
 * The unsafe markup a mutation record says a script added or changed, whether or not it is still
 * there. A node is judged ALONE (elements, attributes, characters): a label and its input may be
 * added in separate commits, so references and visible destinations are left to the look at each step.
 */
function recordProblems(record: MutationRecord): string[] {
  const { target } = record;

  if (record.type === 'childList') return [...record.addedNodes].flatMap(unsafeNodesIn);

  if (record.type === 'characterData') {
    // What the text was before it changed is judged too: a character put in and taken out is still one.
    const before = hiddenCharacterProblem({ value: record.oldValue ?? '', where: 'the text' });

    return [...before, ...unsafeNodesIn(target)];
  }

  const name = record.attributeName;

  // The attribute is judged by its name and the value it had, whether or not it is still there.
  if (!(target instanceof Element) || name === null) return [];

  return unsafeAttributeOf({
    element: target,
    name,
    value: record.oldValue ?? target.getAttribute(name) ?? '',
  });
}

/**
 * Watches the whole document for the life of one fixture: every node or attribute a script adds
 * or changes is swept as it appears (a node gone a moment later is still found), and
 * `Element.prototype.attachShadow` is spied on to write down every call, since a closed shadow
 * root cannot be read afterwards. Call `stop` to put both back.
 */
export function watchPage(): PageWatch {
  const records: MutationRecord[] = [];
  const shadowCalls = vi.spyOn(Element.prototype, 'attachShadow');
  let shadowSeen = 0;
  const observer = new MutationObserver((batch) => {
    records.push(...batch);
  });

  observer.observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeOldValue: true,
    characterData: true,
    characterDataOldValue: true,
  });

  return {
    collect: () => {
      const hosts = shadowCalls.mock.contexts.slice(shadowSeen);

      shadowSeen += hosts.length;
      records.push(...observer.takeRecords());

      return [
        ...hosts.map((host) => {
          const tag = host instanceof Element ? host.localName : 'unknown';

          return `attachShadow called on <${tag}>`;
        }),
        ...records.splice(0).flatMap(recordProblems),
      ];
    },
    stop: () => {
      observer.disconnect();
      shadowCalls.mockRestore();
    },
  };
}

/** The head and the body as they are now. */
export function pageBaseline(): PageBaseline {
  return { head: [...document.head.children], body: [...document.body.children] };
}

/** Takes away what a fixture left in the head or the body after it was unmounted, and says what it was. */
export function removeLeftBehind(baseline: PageBaseline): string[] {
  const left = [
    ...[...document.head.children]
      .filter((child) => !baseline.head.includes(child))
      .map((child) => ({ child, where: 'head' })),
    ...[...document.body.children]
      .filter((child) => !baseline.body.includes(child))
      .map((child) => ({ child, where: 'body' })),
  ];

  for (const { child } of left) child.remove();

  return left.map(({ child, where }) => `<${child.localName}> left in <${where}> after unmount`);
}
