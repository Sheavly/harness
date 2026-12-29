// `harness/no-web-document-keys`: no key listener on the whole page in the web UI's source, but the
// one file that captures the keyboard for a live view (`web-ui-confinement.js` names it). A page
// wide key listener hears what the user types into anything. Like its siblings
// (`web-html-syntax.js`) it is a best-effort guard for the cheap and likely patterns, read from
// the AST where a name is written; what it cannot see stays with review (the rules doc lists it).

/** The key events a listener on the whole page would hear. */
const KEY_EVENTS = '/^(keydown|keyup|keypress)$/';
/** The key event handler properties of an element, as `onkeydown` is assigned. */
const KEY_HANDLERS = '/^on(keydown|keyup|keypress)$/';
/** The names the page is held by: the window, however it is spelled, and the document. */
const PAGE_NAMES = '/^(window|globalThis|self|top|parent|frames|document)$/';
/** The members that lead to the page from another part of it: `window.top`, `document.body`, `frame.contentWindow`. */
const PAGE_MEMBERS =
  '/^(document|body|documentElement|defaultView|ownerDocument|window|globalThis|self|top|parent|frames|contentWindow|contentDocument)$/';

/**
 * Selectors for the node at `field` (`''` is the node itself) being the page: a page name, or a
 * member that leads to it (`window.document`, `document.body`, `el.ownerDocument`, `frame.contentWindow`).
 */
function pageAt(field) {
  const at = field === '' ? '' : `${field}.`;

  return [
    `[${at}name=${PAGE_NAMES}]`,
    `[${at}type='MemberExpression'][${at}property.name=${PAGE_MEMBERS}]`,
  ];
}

/**
 * Selectors for the node at `field` being the page held in a variable: a page name, or a member of
 * a page name (`window.document`, `document.defaultView`, `window.parent`). The member's object must
 * be the page, so `rect.top` or `props.parent` is not one.
 */
function heldPageAt(field) {
  return [
    `[${field}.type='Identifier'][${field}.name=${PAGE_NAMES}]`,
    `[${field}.type='MemberExpression'][${field}.property.name=${PAGE_MEMBERS}][${field}.object.name=${PAGE_NAMES}]`,
  ];
}

/**
 * A call whose first argument is a key event, as a string or a template with no part, or one that
 * cannot be read (a variable, a call, a spread, none), so the event name is always written out.
 */
function withKeyEvent(call) {
  return [
    `${call}[arguments.0.type='Literal'][arguments.0.value=${KEY_EVENTS}]`,
    `${call}[arguments.0.type='TemplateLiteral'][arguments.0.expressions.length=0][arguments.0.quasis.0.value.cooked=${KEY_EVENTS}]`,
    `${call}:not([arguments.0.type='Literal']):not([arguments.0.type='TemplateLiteral'][arguments.0.expressions.length=0])`,
  ];
}

const ADD_LISTENER = "CallExpression[callee.property.name='addEventListener']";
const ADD_LISTENER_COMPUTED = "CallExpression[callee.property.value='addEventListener']";
const LISTENER_MEMBER = "[property.name='addEventListener']";
const LISTENER_MEMBER_COMPUTED = "[property.value='addEventListener']";
const NOT_A_CALL = ':not(CallExpression > MemberExpression.callee)';

const LISTENER_MESSAGE =
  "Do not listen for keys on the whole page: `addEventListener` of `keydown`, `keyup` or `keypress` on `document`, `window` (or `self`, `top`, `parent`, `document.body`, `ownerDocument`, `contentWindow`...), bare or as `addEventListener.call(...)`, taken out of the page (`const { addEventListener } = document`, `const add = window.addEventListener`) or as an `onkeydown` assignment. A key listener on the page hears what the user types into anything, which is how a capture of the keyboard would reach the page or the page would read a capture. Only the media component's key capture (`apps/web-ui/src/catalogue/captured-keys.helper.ts`) does, while the user has captured a live view: it listens on the window in the capture phase, stops each key before the page sees it, and the runtime keeps Escape out of what is forwarded. Anything else listens on its own element (`onKeyDown`, or `addEventListener` on a ref) and is only ever told keys that go to that element. A key type held in a variable cannot be read, so it is refused on the page too: write the event name.";
const HELD_PAGE_MESSAGE =
  'Do not keep the page (`document`, `window`, `self`, `top`, `parent`, or a member of one such as `window.document`, `document.body`, `window.parent`) in another variable or a destructuring: the rule that keeps key listeners off the page reads `addEventListener` on the page by name, so an alias hides one. Call what you need on `document` or `window` itself.';

export const WEB_DOCUMENT_KEYS_RULES = {
  'no-web-document-keys': [
    {
      selector: [
        // `document.addEventListener('keydown', f)`, `window.parent.addEventListener(...)`, `d['addEventListener'](...)`.
        ...[ADD_LISTENER, ADD_LISTENER_COMPUTED].flatMap((call) =>
          pageAt('callee.object').flatMap((page) => withKeyEvent(`${call}${page}`)),
        ),
        // `addEventListener('keydown', f)`: the window's own, as a bare name.
        ...withKeyEvent("CallExpression[callee.name='addEventListener']"),
        // `addEventListener.call(window, ...)`, and the same with `apply` and `bind`.
        "MemberExpression[object.name='addEventListener'][property.name=/^(call|apply|bind)$/]",
        // `document.addEventListener.call(...)`, `const add = window.addEventListener`: the method
        // taken from the page, which any call can then make.
        ...[LISTENER_MEMBER, LISTENER_MEMBER_COMPUTED].flatMap((member) =>
          pageAt('object').map((page) => `MemberExpression${member}${page}${NOT_A_CALL}`),
        ),
        // `const { addEventListener } = document`, `({ addEventListener: add } = window)`.
        ...pageAt('init').flatMap((page) =>
          ['name', 'value'].map(
            (key) =>
              `VariableDeclarator${page} > ObjectPattern > Property[key.${key}='addEventListener']`,
          ),
        ),
        ...pageAt('right').flatMap((page) =>
          ['name', 'value'].map(
            (key) =>
              `AssignmentExpression${page} > ObjectPattern.left > Property[key.${key}='addEventListener']`,
          ),
        ),
        // `document.onkeydown = f`, `document.body['onkeyup'] = f`.
        ...pageAt('left.object').flatMap((page) => [
          `AssignmentExpression[left.type='MemberExpression'][left.computed=false][left.property.name=${KEY_HANDLERS}]${page}`,
          `AssignmentExpression[left.type='MemberExpression'][left.computed=true][left.property.value=${KEY_HANDLERS}]${page}`,
        ]),
      ].join(', '),
      message: LISTENER_MESSAGE,
    },
    {
      selector: [
        // `const d = document`, `const w = window.parent`, `d = document.defaultView`.
        ...heldPageAt('init').map((page) => `VariableDeclarator[id.type='Identifier']${page}`),
        ...heldPageAt('right').map((page) => `AssignmentExpression[left.type='Identifier']${page}`),
        // `const { document: d } = window`, `const { top } = window`.
        `VariableDeclarator[init.type='Identifier'][init.name=${PAGE_NAMES}] > ObjectPattern > Property[key.name=${PAGE_MEMBERS}]`,
      ].join(', '),
      message: HELD_PAGE_MESSAGE,
    },
  ],
};
