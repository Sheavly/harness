// The web UI's page runs under a policy with no inline script and Trusted Types
// (`apps/web-ui/src/security-headers`), and the lint rules here keep its source from writing what
// that policy exists to stop: HTML from a string, code from a string, and a store the page could
// leave a secret in. Each family is its own `harness/*` rule, enabled for the web UI in
// `web-ui-confinement.js`, because a rule set by several blocks keeps only the last block's
// options (`no-restricted-*`) and would lose these in a folder that already sets its own.
//
// They are a best-effort guard for the cheap and likely patterns, not a proof: a selector sees the
// name where it is written, as a member (`el.innerHTML`, `el?.innerHTML`, `el['innerHTML']`,
// ``el[`innerHTML`]``), as a property of an object or a pattern (`{ innerHTML }`,
// `const { innerHTML } = el`), as a JSX attribute, and through the global objects (`window`,
// `top`, `document.defaultView`, ...). What it cannot see stays with the page's policy (no
// `unsafe-eval`, no `unsafe-inline`, Trusted Types) and with review (the rules doc lists it): a
// name built at run time (`el['inner' + 'HTML']`), `Reflect.get`, a global held in a variable,
// and the constructor reached through a function (`(() => {}).constructor('code')`).

import { WEB_DOCUMENT_KEYS_RULES } from './web-document-keys-syntax.js';

/** The names that put a string into the document as markup, as a property or a JSX attribute. */
const HTML_SINKS =
  '/^(innerHTML|outerHTML|insertAdjacentHTML|setHTMLUnsafe|parseHTMLUnsafe|createContextualFragment|srcdoc|srcDoc|dangerouslySetInnerHTML)$/';
const DOCUMENT_WRITES = '/^(write|writeln)$/';
const TIMERS = '/^(setTimeout|setInterval)$/';
const STORES = '/^(localStorage|sessionStorage)$/';
/** The global objects a name can be read from: `window.eval`, `top.localStorage`. */
const GLOBALS = '/^(window|globalThis|self|top|parent|frames)$/';
/** The members that lead to a global object: `window.top`, `document.defaultView`, `frame.contentWindow`. */
const GLOBAL_MEMBERS = '/^(window|globalThis|self|top|parent|frames|defaultView|contentWindow)$/';
/**
 * An attribute that sets markup or script: `srcdoc`, and every `on` followed by letters only (an
 * event handler: `onclick`, `onerror`, `onanimationend`...), in any case. A list of the handlers
 * the DOM defines would be out of date with the next one; `on[a-z]+` accepts one false positive
 * (`online`), which is not an HTML attribute (a custom one is `data-online`, with a hyphen).
 */
const MARKUP_ATTRIBUTE = '/^(srcdoc|on[a-z]+)$/i';
/**
 * A relative import of a test helper from production code: a path with a `testing` folder in it,
 * or whose last segment has a `.fake` or `.test` dotted segment (`y.fake`, `y.fake.js`,
 * `y.fake.helper.js`, `x.test`, `x.test.helper.js`), whatever follows it. Another workspace's
 * fakes are `harness/imports`'s (`fakeInSource`).
 */
const TESTING_IMPORT =
  '/^\\.\\.?\\/(?:.*\\/)?testing\\/|^\\.(?:.*\\/)?[^\\/]*\\.(?:fake|test)(?:\\.[^\\/]*)?$/';

/**
 * A member named by `names`, however it is written: a dot, a literal or a template with no part.
 * `object` narrows what it is read from, `parent` is what it must be inside and `field` which
 * field of that parent it is.
 */
function memberNamed(params) {
  const { names, object = '', parent = '', field = '' } = params;
  const head = `${parent}MemberExpression${field}${object}`;

  return [
    `${head}[computed=false][property.name=${names}]`,
    `${head}[computed=true][property.value=${names}]`,
    `${head}[computed=true][property.type='TemplateLiteral'][property.expressions.length=0][property.quasis.0.value.cooked=${names}]`,
  ];
}

/** A member named by `names` of a global object, itself written as a name or as a member of one. */
function memberOfGlobal(names) {
  return [
    ...memberNamed({ names, object: `[object.name=${GLOBALS}]` }),
    ...memberNamed({ names, object: `[object.property.name=${GLOBAL_MEMBERS}]` }),
  ];
}

/** A destructuring of a global object: `const { x } = window`, `const { x } = document.defaultView`. */
function destructuredFromGlobal(property) {
  const pattern = `> ObjectPattern > Property[shorthand=false][key.name=${property}]`;

  return [
    `VariableDeclarator[init.name=${GLOBALS}] ${pattern}`,
    `VariableDeclarator[init.property.name=${GLOBAL_MEMBERS}] ${pattern}`,
  ];
}

/** A property of an object or a pattern named by `names`: `{ x }`, `{ x: 1 }`, `{ 'x': 1 }`, `{ ['x']: 1 }`. */
function propertyNamed(names) {
  return [
    `Property[computed=false][key.name=${names}]`,
    `Property[key.type='Literal'][key.value=${names}]`,
    `Property[computed=true][key.type='TemplateLiteral'][key.expressions.length=0][key.quasis.0.value.cooked=${names}]`,
  ];
}

/**
 * A reference to the global `name`: an identifier that is not the name of a member, a property key
 * or a declared field, which are other things that happen to be called the same (`more` names
 * others a reference may be, such as a type). A shorthand property (`{ eval }`) is a reference as
 * well as a key, and is reported once, as the reference.
 */
function bareReference(params) {
  const { names, more = [] } = params;
  const keys = [
    'MemberExpression[computed=false] > Identifier.property',
    'Property[computed=false] > Identifier.key',
    'TSPropertySignature[computed=false] > Identifier.key',
    'PropertyDefinition[computed=false] > Identifier.key',
    'MethodDefinition[computed=false] > Identifier.key',
    ...more,
  ];

  return `Identifier[name=${names}]:not(${keys.join(', ')})`;
}

/** Where the name `Function` is not the constructor: a type, `Function.prototype`, `instanceof`. */
const FUNCTION_NOT_A_VALUE = [
  'TSTypeReference > Identifier.typeName',
  'TSClassImplements > Identifier.expression',
  'TSInterfaceHeritage > Identifier.expression',
  "MemberExpression[computed=false][property.name='prototype'] > Identifier.object",
  "BinaryExpression[operator='instanceof'] > Identifier.right",
];

const HTML_MESSAGE =
  'Do not put a string into the page as markup: no `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `setHTMLUnsafe`, `parseHTMLUnsafe`, `createContextualFragment`, `srcdoc` or `dangerouslySetInnerHTML`, however it is written (a dot, a literal key, optional chaining, a destructuring, a JSX attribute). The page runs under Trusted Types and a policy with no inline script, so a string of HTML is what an attacker would use. Render text through React (`{text}`) or set `textContent`.';
const WRITE_MESSAGE =
  'Do not write to the document with `document.write` or `document.writeln` (or by destructuring them): they parse a string as markup and script. Render through React, or build nodes with `createElement` and set `textContent`.';
const ATTRIBUTE_MESSAGE =
  'Do not set `srcdoc` or an `on...` handler with `setAttribute`: it is markup or script from a string, the same as `innerHTML`. Render through React, and attach a listener with `addEventListener`.';
const OPEN_MESSAGE =
  'Do not call `document.open()`: it reopens the document for `document.write`. Render through React.';
const ALIAS_MESSAGE =
  'Do not keep `document` in another variable: the rules read `document.write` and `document.open` by name, so an alias hides them. Call what you need on `document` itself.';
const EVAL_MESSAGE =
  'Do not run code from a string: no `eval`, not as an alias, a global member (`window.eval`, `top.eval`) or `(0, eval)`. The page runs under a policy that refuses it, and a string that reaches it is an injection. Write the code.';
const FUNCTION_MESSAGE =
  'Do not build a function from a string: no `new Function(...)`, no `Function(...)` and no `Function` held in a variable, also through `window` or `globalThis`. The type `Function` is fine. Write the function.';
const TIMER_MESSAGE =
  'Do not give `setTimeout` or `setInterval` a string: it is run as code, like `eval`. Pass a function.';
const SCRIPT_MESSAGE =
  "Do not create a `script` element: the page loads its code from the built bundle only. Import the module, or load it with `import('./x.js')`.";
const STORAGE_MESSAGE =
  'Do not use `localStorage` or `sessionStorage`: the page keeps nothing in the browser, so a secret cannot be left in a store a script or an extension could read. The session is an HttpOnly cookie the page never sees; keep any other state in memory.';
const COOKIE_MESSAGE =
  'Do not write `document.cookie`: the page keeps nothing in the browser, and the session cookie is HttpOnly, set by the gateway and never by the page. Keep state in memory.';
const TESTING_MESSAGE =
  'Production code does not import a test helper: a `testing/` folder and a `.fake` module are for tests and fakes. Move what the page needs out of `testing/`, and let the test import the fake.';

export const WEB_HTML_SYNTAX_RULES = {
  'no-web-html-injection': [
    {
      selector: [
        ...memberNamed({ names: HTML_SINKS }),
        ...propertyNamed(HTML_SINKS),
        `JSXAttribute[name.name=${HTML_SINKS}]`,
      ].join(', '),
      message: HTML_MESSAGE,
    },
    {
      selector: [
        ...memberNamed({ names: DOCUMENT_WRITES, object: "[object.name='document']" }),
        ...memberNamed({ names: DOCUMENT_WRITES, object: '[object.property.name=document]' }),
        `VariableDeclarator[init.name='document'] > ObjectPattern > Property[key.name=${DOCUMENT_WRITES}]`,
      ].join(', '),
      message: WRITE_MESSAGE,
    },
    {
      selector: [
        `CallExpression[callee.property.name='setAttribute'][arguments.0.type='Literal'][arguments.0.value=${MARKUP_ATTRIBUTE}]`,
        `CallExpression[callee.property.name='setAttribute'][arguments.0.type='TemplateLiteral'][arguments.0.quasis.0.value.cooked=${MARKUP_ATTRIBUTE}]`,
        `CallExpression[callee.property.value='setAttribute'][arguments.0.type='Literal'][arguments.0.value=${MARKUP_ATTRIBUTE}]`,
      ].join(', '),
      message: ATTRIBUTE_MESSAGE,
    },
    {
      selector: [
        "CallExpression[callee.object.name='document'][callee.property.name='open']",
        "CallExpression[callee.object.property.name='document'][callee.property.name='open']",
      ].join(', '),
      message: OPEN_MESSAGE,
    },
    {
      selector: [
        "VariableDeclarator[id.type='Identifier'][init.name='document']",
        "AssignmentExpression[right.name='document']",
        `VariableDeclarator[id.type='Identifier'][init.type='MemberExpression'][init.object.name=${GLOBALS}][init.property.name='document']`,
        `AssignmentExpression[right.type='MemberExpression'][right.object.name=${GLOBALS}][right.property.name='document']`,
        `VariableDeclarator[init.name=${GLOBALS}] > ObjectPattern > Property[shorthand=false][key.name='document']`,
      ].join(', '),
      message: ALIAS_MESSAGE,
    },
  ],
  'no-web-dynamic-code': [
    {
      selector: [
        bareReference({ names: "'eval'" }),
        ...memberOfGlobal("'eval'"),
        ...destructuredFromGlobal("'eval'"),
      ].join(', '),
      message: EVAL_MESSAGE,
    },
    {
      selector: [
        bareReference({ names: "'Function'", more: FUNCTION_NOT_A_VALUE }),
        ...memberOfGlobal("'Function'"),
        ...destructuredFromGlobal("'Function'"),
      ].join(', '),
      message: FUNCTION_MESSAGE,
    },
    {
      selector: [
        `CallExpression[callee.name=${TIMERS}][arguments.0.type='TemplateLiteral']`,
        `CallExpression[callee.name=${TIMERS}][arguments.0.type='Literal'][arguments.0.value=/./]`,
        `CallExpression[callee.name=${TIMERS}][arguments.0.type='BinaryExpression'][arguments.0.left.value=/./]`,
        `CallExpression[callee.name=${TIMERS}][arguments.0.type='BinaryExpression'][arguments.0.right.value=/./]`,
        `CallExpression[callee.name=${TIMERS}][arguments.0.type='BinaryExpression'][arguments.0.left.left.value=/./]`,
        `CallExpression[callee.object.name=${GLOBALS}][callee.property.name=${TIMERS}][arguments.0.type='TemplateLiteral']`,
        `CallExpression[callee.object.name=${GLOBALS}][callee.property.name=${TIMERS}][arguments.0.type='Literal'][arguments.0.value=/./]`,
        `CallExpression[callee.object.property.name=${GLOBAL_MEMBERS}][callee.property.name=${TIMERS}][arguments.0.type='TemplateLiteral']`,
        `CallExpression[callee.object.property.name=${GLOBAL_MEMBERS}][callee.property.name=${TIMERS}][arguments.0.type='Literal'][arguments.0.value=/./]`,
      ].join(', '),
      message: TIMER_MESSAGE,
    },
    {
      selector: "CallExpression[callee.property.name='createElement'][arguments.0.value='script']",
      message: SCRIPT_MESSAGE,
    },
  ],
  'no-web-storage': [
    {
      selector: [
        bareReference({ names: STORES }),
        ...memberOfGlobal(STORES),
        ...destructuredFromGlobal(STORES),
      ].join(', '),
      message: STORAGE_MESSAGE,
    },
    {
      selector: [
        ...memberNamed({
          names: "'cookie'",
          parent: 'AssignmentExpression > ',
          field: '.left',
          object: "[object.name='document']",
        }),
        ...memberNamed({
          names: "'cookie'",
          parent: 'AssignmentExpression > ',
          field: '.left',
          object: '[object.property.name=document]',
        }),
      ].join(', '),
      message: COOKIE_MESSAGE,
    },
  ],
  ...WEB_DOCUMENT_KEYS_RULES,
  'no-web-testing-import': [
    {
      selector: [
        `ImportDeclaration[source.value=${TESTING_IMPORT}]`,
        `ExportNamedDeclaration[source.value=${TESTING_IMPORT}]`,
        `ExportAllDeclaration[source.value=${TESTING_IMPORT}]`,
        `ImportExpression[source.value=${TESTING_IMPORT}]`,
        `ImportExpression[source.type='TemplateLiteral'][source.expressions.length=0][source.quasis.0.value.cooked=${TESTING_IMPORT}]`,
      ].join(', '),
      message: TESTING_MESSAGE,
    },
  ],
};
