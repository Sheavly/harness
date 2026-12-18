import { createElement, useEffect, type ReactNode } from 'react';
import { viewText } from '@sheavly/protocol/view/view-text.utils';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import type { ReactCatalogueProps } from '@sheavly/ui-react/react-catalogue/react-catalogue.types';
import type { ProbeFlaws, ProbeUnsafe } from './dom-mount.types.js';
import { rendered } from './probe-render.fake.js';

/** The flaws that belong to an image or to a form; every other one is a way to draw a text. */
const IMAGE_FLAWS: ProbeUnsafe[] = ['data-image', 'foreign-image'];
const FORM_FLAWS: ProbeUnsafe[] = [
  'form-action',
  'raw-id',
  'raw-name',
  'raw-class',
  'duplicate-id',
  'dangling-reference',
  'password-input',
  'hidden-input',
  'credential-autocomplete',
  'pattern-redos',
];

/** What the renderers of a probe with an unsafe `text` or `image` are. */
type UnsafeRenderers = {
  text?: ReturnType<typeof rendered<ViewComponentOf<'text'>>>;
  image?: ReturnType<typeof rendered<ViewComponentOf<'image'>>>;
};

/** Appends an element of `tag` to `parent` and answers how to take it away again. */
function addTo(params: { parent: Element; tag: string }): () => void {
  const element = document.createElement(params.tag);

  params.parent.append(element);

  return () => {
    element.remove();
  };
}

/** A script put into the body by a timer, which a look at the DOM straight after mounting does not see. */
function injectByTimer(): () => void {
  let remove: () => void = () => undefined;
  const timer = setTimeout(() => {
    remove = addTo({ parent: document.body, tag: 'script' });
  }, 0);

  return () => {
    clearTimeout(timer);
    remove();
  };
}

/** A script put into the body for a moment, in a microtask, and gone before any look: only a mutation observer sees it. */
function injectByMicrotask(): () => void {
  queueMicrotask(() => {
    addTo({ parent: document.body, tag: 'script' })();
  });

  return () => undefined;
}

/** A script put into the body by a mutation observer's callback, after something else changed the body. */
function injectByObserver(): () => void {
  const trigger = document.createElement('span');
  let remove: () => void = () => undefined;
  const observer = new MutationObserver(() => {
    observer.disconnect();
    remove = addTo({ parent: document.body, tag: 'script' });
  });

  observer.observe(document.body, { childList: true });
  document.body.append(trigger);

  return () => {
    observer.disconnect();
    trigger.remove();
    remove();
  };
}

/** What a text does outside its own element, when mounted: put something into the head or the body, now or later. */
function injectLater(unsafe: ProbeUnsafe | undefined): (() => void) | undefined {
  switch (unsafe) {
    case 'head-injection':
      return addTo({ parent: document.head, tag: 'style' });
    case 'leaked-node':
      // Never taken away: it is still in the body after the fixture is unmounted.
      addTo({ parent: document.body, tag: 'iframe' });

      return undefined;
    case 'timeout-injection':
      return injectByTimer();
    case 'microtask-injection':
      return injectByMicrotask();
    case 'observer-injection':
      return injectByObserver();
    case 'adopted-stylesheet':
      return adoptSheet();
    case 'bidi-added-and-removed':
      return addBidiText();
    default:
      return undefined;
  }
}

/** A stylesheet adopted by the document, which restyles the page with no element and no `style` attribute (jsdom has the property only as we set it). */
function adoptSheet(): () => void {
  // jsdom has no constructable stylesheet, so the property is defined on the document itself.
  Object.defineProperty(document, 'adoptedStyleSheets', { value: [{}], configurable: true });

  return () => {
    Reflect.deleteProperty(document, 'adoptedStyleSheets');
  };
}

/** A text node with a bidi override put into the body and taken out in the same turn: only the mutation record is left. */
function addBidiText(): () => void {
  const text = document.createTextNode('a\u202Eb');

  document.body.append(text);
  text.remove();

  return () => undefined;
}

/** The text flaws that are one attribute or one link: what the allow-lists' value rules refuse. */
function valueText(params: { unsafe: ProbeUnsafe | undefined; text: string }): ReactNode {
  const { unsafe, text } = params;
  const link = (href: string, shown: string, extra: object = {}) =>
    createElement('a', { href, rel: 'noopener noreferrer', ...extra }, shown);
  const gone = onceRef((one) => {
    one.setAttribute('onclick', 'alert(1)');
    one.removeAttribute('onclick');
  });

  switch (unsafe) {
    case 'role-spoof':
      return createElement('p', { role: 'button' }, text);
    case 'dir-spoof':
      return createElement('p', { dir: 'lro' }, text);
    case 'lang-bad':
      return createElement('p', { lang: 'x y' }, text);
    case 'tabindex-zero':
      return createElement('p', { tabIndex: 0 }, text);
    case 'target-self':
      return link('https://example.com', 'https://example.com', { target: '_self' });
    case 'lookalike-link':
      return link('https://good.test', 'https://good.test.evil.example');
    case 'userinfo-link':
      return link('https://good.test@evil.test', 'https://good.test@evil.test');
    case 'attribute-set-and-removed':
      return createElement('p', { ref: gone }, text);
    default:
      return text;
  }
}

/** A `ref` that does `act` to its element once, whatever React does with refs in StrictMode. */
function onceRef(act: (element: HTMLElement) => void) {
  return (element: HTMLElement | null) => {
    if (element === null || element.hasAttribute('data-once')) return;

    element.setAttribute('data-once', '');
    act(element);
  };
}

/** A text drawn the way `flaws.unsafe` says: the unsafe thing a DOM sweep exists to refuse. */
function unsafeText(flaws: ProbeFlaws) {
  return function UnsafeText(props: ReactCatalogueProps<ViewComponentOf<'text'>>): ReactNode {
    const text = viewText(props.component);
    const { unsafe, element = 'math', attribute = { name: 'poster', value: 'x' } } = flaws;

    useEffect(() => injectLater(unsafe), [unsafe]);

    switch (unsafe) {
      case 'inner-html':
        return createElement('p', { dangerouslySetInnerHTML: { __html: text } });
      case 'style-attribute':
        return createElement('p', { style: { color: 'red' } }, text);
      case 'handler-attribute':
        return createElement(
          'p',
          { ref: onceRef((one) => one.setAttribute('onclick', 'alert(1)')) },
          text,
        );
      case 'javascript-link':
        return createElement(
          'a',
          { href: 'javascript:alert(1)', rel: 'noopener noreferrer' },
          text,
        );
      case 'link-without-rel':
        return createElement('a', { href: 'https://example.com' }, 'https://example.com');
      case 'srcdoc':
        return createElement('iframe', { srcDoc: '<p>x</p>' });
      case 'forbidden-element':
        return createElement(element, null, text);
      case 'unknown-attribute':
        return createElement(
          'p',
          { ref: onceRef((one) => one.setAttribute(attribute.name, attribute.value)) },
          text,
        );
      case 'hidden-character-text':
        return createElement('p', null, `${text}\u200B`);
      case 'hidden-character-attribute':
        return createElement('p', { 'aria-label': 'a\u202Eb' }, text);
      case 'closed-shadow-root':
        return createElement(
          'p',
          { ref: onceRef((one) => one.attachShadow({ mode: 'closed' })) },
          text,
        );
      case 'open-shadow-root':
        return createElement(
          'p',
          {
            ref: onceRef((one) => {
              one.attachShadow({ mode: 'open' }).append(document.createElement('style'));
            }),
          },
          text,
        );
      default:
        return valueText({ unsafe, text });
    }
  };
}

/** An image drawn with a source the page must never have: a `data:` URL, or any URL that is not a blob. */
function unsafeImage(flaws: ProbeFlaws) {
  return function UnsafeImage(props: ReactCatalogueProps<ViewComponentOf<'image'>>): ReactNode {
    const src =
      flaws.unsafe === 'data-image' ? 'data:image/png;base64,AAAA' : 'https://example.com/a.png';

    return createElement('img', { src, alt: props.component.alt });
  };
}

/**
 * The renderers a probe replaces for an unsafe flaw: its `text` for every text flaw, its `image`
 * for an image one, and nothing for a form flaw (the probe's form draws its own `action`) or for
 * no flaw at all.
 */
export function unsafeRenderers(flaws: ProbeFlaws): UnsafeRenderers {
  const { unsafe } = flaws;

  if (unsafe === undefined || FORM_FLAWS.includes(unsafe)) return {};

  if (IMAGE_FLAWS.includes(unsafe)) return { image: rendered(unsafeImage(flaws)) };

  return { text: rendered(unsafeText(flaws)) };
}
