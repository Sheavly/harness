import { harnessPlugin } from '../plugin.js';
import { typescriptRuleTester } from '../testing/rule-tester.fake.js';

const tester = typescriptRuleTester({
  ecmaVersion: 'latest',
  sourceType: 'module',
  parserOptions: { ecmaFeatures: { jsx: true } },
});

/** Each code is one error of the message `messageId`. */
function invalidWith(params) {
  const { codes, messageId, count = 1 } = params;

  return codes.map((code) => ({
    code,
    errors: Array.from({ length: count }, () => ({ messageId })),
  }));
}

const SINKS = [
  'innerHTML',
  'outerHTML',
  'insertAdjacentHTML',
  'setHTMLUnsafe',
  'parseHTMLUnsafe',
  'createContextualFragment',
  'srcdoc',
  'srcDoc',
  'dangerouslySetInnerHTML',
];

/** One snippet per way of writing `name`, each of which must be one error. */
function formsOf(name) {
  return [
    `el.${name} = x;`,
    `const value = el.${name};`,
    `el.${name}(x);`,
    `const value = el?.${name};`,
    `el?.${name}?.(x);`,
    `el['${name}'] = x;`,
    `el["${name}"](x);`,
    `el[\`${name}\`] = x;`,
    `const { ${name} } = el;`,
    `const { ${name}: renamed } = el;`,
    `const { '${name}': renamed } = el;`,
    `const { ['${name}']: renamed } = el;`,
    `const options = { ${name}: x };`,
    `const options = { '${name}': x };`,
    `const options = { ${name} };`,
    `window.document.body.${name} = x;`,
    `this.node.${name} = x;`,
    `<div ${name}={x} />;`,
    `<iframe ${name}="<b>x</b>" />;`,
  ];
}

tester.run('no-web-html-injection', harnessPlugin.rules['no-web-html-injection'], {
  valid: [
    'el.textContent = x;',
    'el.append(x);',
    'el.setAttribute("title", x);',
    '<div>{text}</div>;',
    '<div title={x} className="a" />;',
    'const { children } = props;',
    'const innerHTMLish = 1;',
    'const html = "innerHTML";',
    'const label = `srcdoc`;',
    "console.log('outerHTML');",
    'type Html = { innerHTML: string };',
    'interface Sink { insertAdjacentHTML(position: string, text: string): void }',
    'const parser = new DOMParser();',
    'stream.write(x);',
    'writer.writeln(x);',
    'const write = stream.write;',
    'document.createElement("div");',
    'document.body.append(node);',
    'const { body } = document;',
    "el.setAttribute('class', x);",
    "el.setAttribute('aria-label', x);",
    "el.setAttribute('role', 'button');",
    'el.setAttribute(name, x);',
    "el.getAttribute('srcdoc');",
    "el.setAttribute('data-online', x);",
    "el.setAttribute('on-click', x);",
    "el.setAttribute('on', x);",
    "el.setAttribute('class', 'online');",
    "el.setAttribute('srcdoc-note', x);",
    'const d = other.document;',
    'const { document } = window;',
    "document.getElementById('root');",
    // A word in a comment, a string or JSX text is not a use.
    '// el.innerHTML = x\nconst a = 1;',
    '/* document.open() and document.write(x) */\nconst a = 1;',
    'const text = "document.write(x) and eval(x)";',
    '<p>innerHTML, srcdoc and document.write</p>;',
    // Known gaps, left to review (see rules.md): a name built at run time, Reflect, a computed
    // key held in a variable, and `document` reached through a parameter or a call.
    'function inspect(d = document) { return d; }',
    'inspect(document);',
    'wrap(document).write(x);',
    "el['inner' + 'HTML'] = x;",
    "Reflect.set(el, 'innerHTML', x);",
    'const key = "innerHTML";\nel[key] = x;',
    // Not the markup sink: a function with the same name in a scope of its own.
    'function insert() { return 1; }\ninsert();',
  ],
  invalid: [
    ...SINKS.flatMap((name) => invalidWith({ codes: formsOf(name), messageId: 'm0' })),
    ...invalidWith({
      codes: [
        'document.write(x);',
        'document.writeln(x);',
        'document["write"](x);',
        'document[`writeln`](x);',
        'window.document.write(x);',
        'const w = document.write;',
        'const { write } = document;',
        'const { writeln: w } = document;',
        'document?.write(x);',
      ],
      messageId: 'm1',
    }),
    ...invalidWith({
      codes: [
        "el.setAttribute('srcdoc', x);",
        "el.setAttribute('SRCDOC', x);",
        "el.setAttribute('onclick', x);",
        "el.setAttribute('OnClick', x);",
        "el.setAttribute('onerror', x);",
        'el.setAttribute(`onload`, x);',
        "el['setAttribute']('onerror', x);",
        "el?.setAttribute('srcdoc', x);",
        "el.setAttribute('onanimationend', x);",
        "el.setAttribute('ontoggle', x);",
        "el.setAttribute('onpointerdown', x);",
        "el.setAttribute('onmouseover', x);",
        // `online` is a false positive we accept: `on` and letters only is a handler's shape.
        "el.setAttribute('online', x);",
      ],
      messageId: 'm2',
    }),
    ...invalidWith({
      codes: ['document.open();', 'window.document.open();', 'document?.open();'],
      messageId: 'm3',
    }),
    ...invalidWith({
      codes: [
        'const d = document;',
        'let d;\nd = document;',
        'const d = document, e = 1;',
        'const d = window.document;',
        'const d = globalThis.document;',
        'const d = self.document;',
        'const d = top.document;',
        'let d;\nd = window.document;',
        'const { document: d } = window;',
        'const { document: d } = globalThis;',
      ],
      messageId: 'm4',
    }),
  ],
});

tester.run('no-web-dynamic-code', harnessPlugin.rules['no-web-dynamic-code'], {
  valid: [
    'obj.eval(x);',
    'obj.eval = 1;',
    'const options = { eval: true };',
    'const evaluate = 1;',
    'const label = "eval";',
    'type F = Function;',
    'const handler: Function = () => 1;',
    'function takes(fn: Function) { return fn; }',
    'const run = Function.prototype.call;',
    'setTimeout(() => work(), 1);',
    'setTimeout(work, 1);',
    'setInterval(tick, 1000);',
    'window.setTimeout(work, 1);',
    'setTimeout(5);',
    'setTimeout(delay + 1);',
    'document.createElement("div");',
    'document.createElement(tag);',
    'const script = "script";',
    'obj.Function(x);',
    'const options = { Function: 1 };',
    'const { Function: Constructor } = props;',
    'if (value instanceof Function) work();',
    'interface Task { run: Function }',
    'class Runner implements Function {}',
    'const label = "Function(x)";',
    '// eval(x) and new Function(x)\nconst a = 1;',
    'parent.postMessage(message, origin);',
    'const href = top.location.href;',
    'const own = { eval: 1, top: 2 };',
    // Known gaps, left to review (see rules.md): the constructor reached through a function.
    "(() => {}).constructor('return 1')();",
    "setTimeout(['a'].join(''), 1);",
  ],
  invalid: [
    ...invalidWith({
      codes: [
        'eval(x);',
        '(0, eval)(x);',
        'const run = eval;',
        'const run = [eval];',
        'window.eval(x);',
        'globalThis.eval(x);',
        'self.eval(x);',
        'globalThis["eval"](x);',
        'globalThis[`eval`](x);',
        'const { eval: run } = window;',
        'const { eval } = globalThis;',
        'top.eval(x);',
        'parent.eval(x);',
        "frames.eval('x');",
        'window.top.eval(x);',
        'document.defaultView.eval(x);',
        'frame.contentWindow.eval(x);',
        'const { eval: run } = document.defaultView;',
        'const { eval: run } = top;',
      ],
      messageId: 'm0',
    }),
    ...invalidWith({
      codes: [
        "new Function('return 1');",
        "Function('return 1')();",
        'new Function(...parts);',
        "new window.Function('return 1');",
        "globalThis.Function('return 1');",
        "globalThis['Function']('return 1');",
        'const { Function: F } = window;',
        "const F = Function;\nF('return 1')();",
        'const make = [Function];',
        'export const ctor = Function;',
        'run(Function);',
        "top.Function('return 1');",
        "window.top.Function('return 1');",
        "document.defaultView.Function('return 1');",
        'const { Function: F } = document.defaultView;',
      ],
      messageId: 'm1',
    }),
    ...invalidWith({
      codes: [
        "setTimeout('work()', 1);",
        "setInterval('work()', 1);",
        'setTimeout(`work(${x})`, 1);',
        "setTimeout('work(' + x + ')', 1);",
        "window.setTimeout('work()', 1);",
        "globalThis.setInterval('work()', 1);",
        'setTimeout(`work()`, 1);',
        "top.setTimeout('work()', 1);",
        "parent.setInterval('work()', 1);",
        "document.defaultView.setTimeout('work()', 1);",
        "window.top.setTimeout('work()', 1);",
      ],
      messageId: 'm2',
    }),
    ...invalidWith({
      codes: [
        "document.createElement('script');",
        "const s = document.createElement('script');\ns.src = url;",
        "owner.createElement('script');",
      ],
      messageId: 'm3',
    }),
  ],
});

tester.run('no-web-storage', harnessPlugin.rules['no-web-storage'], {
  valid: [
    'const value = obj.localStorage;',
    'const value = other.sessionStorage;',
    'const options = { localStorage: 1 };',
    'const options = { sessionStorage: store };',
    "const label = 'localStorage';",
    'const label = `sessionStorage`;',
    'type Stores = { localStorage: Storage };',
    'const mine = memoryStorage.getItem(key);',
    'const cache = new Map();',
    'const value = document.cookie;',
    'const own = { top: localValue, parent: 1 };',
    '// localStorage.setItem(k, v) and document.cookie = x\nconst a = 1;',
    // Known gaps, left to review (see rules.md): other stores and a name built at run time.
    'indexedDB.open("db");',
    "window['local' + 'Storage'];",
  ],
  invalid: [
    // Two names, two reports.
    ...invalidWith({
      codes: ['const stores = [localStorage, sessionStorage];'],
      messageId: 'm0',
      count: 2,
    }),
    ...invalidWith({
      codes: [
        'localStorage.setItem(key, value);',
        'sessionStorage.getItem(key);',
        'const store = localStorage;',
        'typeof localStorage;',
        'window.localStorage.clear();',
        'window.sessionStorage;',
        'globalThis.localStorage;',
        'self.sessionStorage.removeItem(key);',
        "window['localStorage'];",
        'window["sessionStorage"];',
        'window[`localStorage`];',
        'globalThis[`sessionStorage`];',
        'const { localStorage } = window;',
        'const { sessionStorage: store } = globalThis;',
        'window?.localStorage;',
        'top.localStorage;',
        'parent.sessionStorage.clear();',
        "frames['localStorage'];",
        'document.defaultView.localStorage;',
        'window.top.sessionStorage;',
        'frame.contentWindow.localStorage;',
        'const { localStorage: store } = document.defaultView;',
      ],
      messageId: 'm0',
    }),
    ...invalidWith({
      codes: [
        "document.cookie = 'a=b';",
        'document["cookie"] = x;',
        'document[`cookie`] = x;',
        'document.cookie += x;',
        "window.document.cookie = 'a=b';",
        'export const set = (v) => (document.cookie = v);',
      ],
      messageId: 'm1',
    }),
  ],
});

tester.run('no-web-document-keys', harnessPlugin.rules['no-web-document-keys'], {
  valid: [
    // Another event, on the page.
    "document.addEventListener('visibilitychange', hide);",
    "window.addEventListener('blur', leave);",
    "window.addEventListener('hashchange', listener);",
    "window.removeEventListener('pagehide', leave);",
    "document.addEventListener('click', onClick, true);",
    'document.addEventListener(`visibilitychange`, hide);',
    // A key on an element of the component: it hears only what goes to that element.
    "stage.addEventListener('keydown', onKey);",
    "this.node.addEventListener('keyup', onKey);",
    "ref.current.addEventListener('keydown', onKey);",
    "const el = document.getElementById('a'); el.addEventListener('keydown', onKey);",
    "document.querySelector('input').addEventListener('keydown', onKey);",
    'stage.onkeydown = onKey;',
    'const view = <input onKeyDown={onKey} onKeyUp={onKey} />;',
    // Keys named as plain text or as a property of something else.
    "const events = ['keydown', 'keyup'];",
    'const options = { keydown: 1, onkeydown: 2 };',
    "document.body.dataset.keydown = 'x';",
    "document.write2('keydown');",
  ],
  invalid: invalidWith({
    codes: [
      // The page's own objects, each of the three key events.
      "document.addEventListener('keydown', onKey);",
      "document.addEventListener('keyup', onKey, true);",
      "document.addEventListener('keypress', onKey, { capture: true });",
      "window.addEventListener('keydown', onKey);",
      "globalThis.addEventListener('keyup', onKey);",
      "self.addEventListener('keypress', onKey);",
      "top.addEventListener('keydown', onKey);",
      // The page reached another way.
      "window.document.addEventListener('keydown', onKey);",
      "document.body.addEventListener('keydown', onKey);",
      "document.documentElement.addEventListener('keyup', onKey);",
      "document.defaultView.addEventListener('keydown', onKey);",
      "node.ownerDocument.addEventListener('keydown', onKey);",
      // Another way of writing the call or the event name.
      "document['addEventListener']('keydown', onKey);",
      'document.addEventListener(`keydown`, onKey);',
      "document?.addEventListener('keydown', onKey);",
      // A type that cannot be read is refused on the page too.
      'document.addEventListener(type, onKey);',
      "window.addEventListener(['key', 'down'].join(''), onKey);",
      'document.addEventListener(`key${phase}`, onKey);',
      // A handler property.
      'document.onkeydown = onKey;',
      'window.onkeyup = onKey;',
      'document.body.onkeypress = onKey;',
      "document['onkeydown'] = onKey;",
      'window.document.onkeydown = null;',
    ],
    messageId: 'm0',
  }),
});

tester.run(
  'no-web-document-keys: the forms that go round it',
  harnessPlugin.rules['no-web-document-keys'],
  {
    valid: [
      // Held values that are not the page: a position, an element, a property of something else.
      'const top = rect.top;',
      'const { top, left } = rect;',
      'const parent = node.parent;',
      'const { parent } = node;',
      "const el = document.getElementById('a');",
      "const first = document.querySelector('input');",
      'const body = props.document.body;',
      'const view = options.window;',
      // Other events, on the page or taken from it with a call that is not a listener.
      "addEventListener('blur', leave);",
      "addEventListener('hashchange', listener, { once: true });",
      "window.parent.addEventListener('message', onMessage);",
      "frame.contentWindow.addEventListener('load', onLoad);",
      "document.addEventListener('visibilitychange', hide);",
      "document.addEventListener?.('click', onClick);",
      // A key on an element, and a listener taken from an element.
      "stage.addEventListener('keydown', onKey);",
      'const { addEventListener } = stage;',
      'const add = stage.addEventListener;',
      "this.node.addEventListener.call(this.node, 'keydown', onKey);",
      // Known gaps, left to review (see rules.md).
      "Reflect.get(document, 'addEventListener')('keydown', f);",
      "EventTarget.prototype.addEventListener.call(document, 'keydown', f);",
      "const key = 'keydown'; stage.addEventListener(key, f);",
    ],
    invalid: [
      // A bare name is the window's own.
      ...invalidWith({
        codes: [
          "addEventListener('keydown', onKey);",
          "addEventListener('keyup', onKey, true);",
          'addEventListener(`keypress`, onKey);',
          'addEventListener(type, onKey);',
          "addEventListener.call(window, 'keydown', onKey);",
          "addEventListener.apply(window, ['keydown', onKey]);",
          'addEventListener.bind(window);',
        ],
        messageId: 'm0',
      }),
      // The window or the document by another way in.
      ...invalidWith({
        codes: [
          "window.parent.addEventListener('keydown', onKey);",
          "window.top.addEventListener('keyup', onKey, true);",
          "self.parent.addEventListener('keypress', onKey);",
          "frame.contentWindow.addEventListener('keydown', onKey);",
          "frame.contentDocument.addEventListener('keydown', onKey);",
          "window.document.body.addEventListener('keydown', onKey);",
          "document.defaultView.parent.addEventListener('keydown', onKey);",
          "parent.addEventListener('keydown', onKey);",
          "frames.addEventListener('keydown', onKey);",
        ],
        messageId: 'm0',
      }),
      // The method taken from the page, which any call can then make.
      ...invalidWith({
        codes: [
          "document.addEventListener.call(document, 'keydown', onKey);",
          "window.addEventListener.apply(window, ['keydown', onKey]);",
          'window.addEventListener.bind(window)("keydown", onKey);',
          'const add = document.addEventListener;',
          "const add = window['addEventListener'];",
          'const add = document.body.addEventListener;',
          'export const add = window.parent.addEventListener;',
          'listeners.push(document.addEventListener);',
        ],
        messageId: 'm0',
      }),
      // The method taken out in a pattern.
      ...invalidWith({
        codes: [
          'const { addEventListener } = document;',
          'const { addEventListener: listen } = window;',
          "const { 'addEventListener': listen } = window.document;",
          'const { addEventListener } = document.body;',
          '({ addEventListener } = document);',
          '({ addEventListener: listen } = window);',
        ],
        messageId: 'm0',
      }),
      // The page held in a variable, so that its listeners cannot be read by name.
      ...invalidWith({
        codes: [
          'const d = document;',
          'const w = window;',
          'const w = globalThis;',
          'let d; d = document;',
          'const d = window.document;',
          'const w = document.defaultView;',
          'const w = window.parent;',
          'const w = window.top;',
          'const b = document.body;',
          'const { document: d } = window;',
          'const { top } = window;',
          'const { body } = document;',
        ],
        messageId: 'm1',
      }),
    ],
  },
);

tester.run('no-web-testing-import', harnessPlugin.rules['no-web-testing-import'], {
  valid: [
    "import { proxy } from '../proxy/proxy.helper.js';",
    "import { x } from './testing-like.js';",
    "import { x } from '../protesting/x.js';",
    "import { x } from './fake-ish.js';",
    "import { x } from './fakery.js';",
    "import { x } from './contest.helper.js';",
    "import { x } from './latest.js';",
    "import { x } from './my.testing.js';",
    "import { x } from './footest.js';",
    "import { x } from './test-utils.js';",
    "import { x } from '../shell/y.faker.js';",
    'const load = () => import(`./page.js`);',
    "import { x } from '@sheavly/client/client/client.helper';",
    // Another workspace's fakes are `harness/imports`'s (`fakeInSource`), not this rule's.
    "import { x } from '@sheavly/client/testing/x.fake';",
    "const label = '../testing/x.js';",
    "const load = () => import('./page.js');",
  ],
  invalid: invalidWith({
    codes: [
      "import { x } from '../testing/x.js';",
      "import { x } from './testing/helper.js';",
      "import { x } from '../../testing/deep/y.js';",
      "import type { T } from '../testing/types.js';",
      "import { x } from './thing.fake.js';",
      "import x from '../gateway/thing.fake';",
      "export { x } from '../testing/x.js';",
      "export * from '../testing/x.js';",
      "export * from './thing.fake.js';",
      "const load = () => import('../testing/z.js');",
      // Every name with a dotted `.fake` or `.test` segment, whatever follows it.
      "import { x } from './y.fake';",
      "import { x } from './y.fake.js';",
      "import { x } from './y.fake.helper';",
      "import { x } from './y.fake.helper.js';",
      "import { x } from '../shell/z.fake.utils.js';",
      "import { x } from './x.test';",
      "import { x } from './x.test.js';",
      "import { x } from './x.test.helper.js';",
      "import { x } from '../a/b/c.test.utils';",
      "export { x } from './y.fake.helper.js';",
      "export * from './x.test.helper.js';",
      "const load = () => import('./y.fake.helper.js');",
      "const load = () => import('./x.test.helper.js');",
      // A template literal with no part is a string, as a dynamic import.
      'const load = () => import(`../testing/z.js`);',
      'const load = () => import(`./y.fake.helper.js`);',
      'const load = () => import(`./x.test.js`);',
    ],
    messageId: 'm0',
  }),
});
