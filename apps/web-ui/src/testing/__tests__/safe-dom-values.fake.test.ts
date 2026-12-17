// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { unsafeMarkupIn } from '../safe-dom.fake.js';

/** A tree of elements from markup, which a test of the rules may write (the web UI never does). */
function dom(markup: string): HTMLElement {
  const root = document.createElement('div');

  root.innerHTML = markup;

  return root;
}

const found = (root: Node, problem: string) =>
  unsafeMarkupIn(root).some((line) => line.includes(problem));

const REL = 'rel="noopener noreferrer"';

describe('V1: autocomplete may only switch autofill off', () => {
  it.each(['current-password', 'new-password', 'username', 'cc-number', 'on', 'email'])(
    'refuses autocomplete=%s',
    (value) => {
      expect(
        found(dom(`<input type="text" autocomplete="${value}">`), 'autocomplete may only be off'),
      ).toBe(true);
    },
  );

  it('lets autocomplete off through', () => {
    expect(unsafeMarkupIn(dom('<input type="text" autocomplete="off">'))).toEqual([]);
  });
});

describe('V2: pattern is not an attribute the catalogue sets', () => {
  it('refuses pattern, whatever it holds: a browser compiles it as a regular expression', () => {
    expect(
      found(
        dom('<input type="text" pattern="(a+)+$">'),
        'pattern attribute on <input> is not allowed',
      ),
    ).toBe(true);
  });

  it.each([
    ['maxlength', '5x'],
    ['minlength', '-1'],
    ['colspan', '1e3'],
  ])('refuses %s=%s: a length is digits', (name, value) => {
    expect(found(dom(`<input type="text" ${name}="${value}">`), 'it is not a whole number')).toBe(
      true,
    );
  });

  it.each([
    ['min', 'a'],
    ['max', '1,5'],
    ['step', '1e5'],
    ['min', '1.2.3'],
  ])('refuses %s=%s: a bound is a number', (name, value) => {
    expect(found(dom(`<input type="number" ${name}="${value}">`), 'it is not a number')).toBe(true);
  });
});

describe('V3: ids, names and references are catalogue tokens, unique and resolved', () => {
  it.each([
    'location',
    'cookie',
    'attributes',
    'body',
    '__proto__',
    'root',
    'V-upper',
    'v-',
    'v-a b',
  ])('refuses the id %s, a name or a for of it', (value) => {
    expect(found(dom(`<p id="${value}"></p>`), 'not a catalogue token')).toBe(true);
    expect(found(dom(`<input type="text" name="${value}">`), 'not a catalogue token')).toBe(true);
    expect(found(dom(`<label for="${value}"></label>`), 'not a catalogue token')).toBe(true);
  });

  it.each([
    'aria-labelledby',
    'aria-describedby',
    'aria-controls',
    'aria-owns',
    'aria-activedescendant',
    'aria-flowto',
    'aria-details',
    'aria-errormessage',
    'headers',
  ])('refuses a view string in %s', (name) => {
    expect(found(dom(`<p ${name}="location"></p>`), 'not a list of catalogue tokens')).toBe(true);
  });

  it('refuses a token of 65 characters after the prefix and accepts 64', () => {
    expect(found(dom(`<p id="v-${'a'.repeat(65)}"></p>`), 'not a catalogue token')).toBe(true);
    expect(unsafeMarkupIn(dom(`<p id="v-${'a'.repeat(64)}"></p>`))).toEqual([]);
  });

  it('refuses two elements with one id', () => {
    expect(found(dom('<p id="v-a"></p><p id="v-a"></p>'), 'duplicate id "v-a"')).toBe(true);
  });

  it('refuses a reference to an id that is not in the document', () => {
    expect(found(dom('<p aria-labelledby="v-missing"></p>'), 'does not resolve')).toBe(true);
    expect(found(dom('<label for="v-missing"></label>'), 'for reference "v-missing"')).toBe(true);
    const table = '<table><tr><th id="v-x"></th><td headers="v-x v-y"></td></tr></table>';

    expect(found(dom(table), 'reference "v-y"')).toBe(true);
  });

  it('accepts a label for an input that is there, and a list of ids that all are', () => {
    expect(
      unsafeMarkupIn(dom('<label for="v-a">A</label><input type="text" id="v-a" name="v-a">')),
    ).toEqual([]);
    expect(
      unsafeMarkupIn(dom('<p aria-describedby="v-a v-b"></p><p id="v-a"></p><p id="v-b"></p>')),
    ).toEqual([]);
  });
});

describe('V4: a role is allowed on the elements that may carry it, and dir is ltr, rtl or auto', () => {
  it.each([
    ['button', 'p'],
    ['link', 'p'],
    ['alert', 'a'],
    ['progressbar', 'progress'],
    ['list', 'ul'],
    ['img', 'div'],
    ['log', 'pre'],
    ['presentation', 'div'],
    ['group', 'p'],
  ])('refuses role %s on <%s>', (role, tag) => {
    expect(
      found(dom(`<${tag} role="${role}"></${tag}>`), `the role ${role} is not allowed on <${tag}>`),
    ).toBe(true);
  });

  it.each([
    ['alert', 'p'],
    ['status', 'span'],
    ['group', 'div'],
    ['region', 'div'],
    ['button', 'button'],
  ])('lets role %s on <%s> through', (role, tag) => {
    expect(unsafeMarkupIn(dom(`<${tag} role="${role}"></${tag}>`))).toEqual([]);
  });

  it.each(['lro', 'rlo', 'ltr rtl', 'LTR'])('refuses dir=%s', (value) => {
    expect(found(dom(`<p dir="${value}"></p>`), 'dir is ltr, rtl or auto')).toBe(true);
  });

  it.each(['ltr', 'rtl', 'auto'])('lets dir=%s through', (value) => {
    expect(unsafeMarkupIn(dom(`<p dir="${value}"></p>`))).toEqual([]);
  });
});

describe('V5: classes are catalogue tokens, input and button types are a short list', () => {
  it.each(['evil', 'sw-', 'SW-x', 'sw-a b', 'sw-a_b', 'sw-a sw-b evil'])(
    'refuses class=%s',
    (value) => {
      expect(found(dom(`<p class="${value}"></p>`), 'a class is not a catalogue token')).toBe(true);
    },
  );

  it('accepts a list of catalogue classes', () => {
    expect(unsafeMarkupIn(dom('<p class="sw-a sw-b-c"></p>'))).toEqual([]);
  });

  it.each([
    'file',
    'password',
    'hidden',
    'image',
    'reset',
    'submit',
    'button',
    'range',
    'date',
    'color',
  ])('refuses <input type=%s>', (type) => {
    expect(found(dom(`<input type="${type}">`), `the type ${type} is not allowed on <input>`)).toBe(
      true,
    );
  });

  it.each(['text', 'number', 'email', 'url', 'checkbox', 'radio'])(
    'lets <input type=%s> through',
    (type) => {
      expect(unsafeMarkupIn(dom(`<input type="${type}">`))).toEqual([]);
    },
  );

  it.each(['reset', 'image', 'menu'])('refuses <button type=%s>', (type) => {
    expect(
      found(dom(`<button type="${type}"></button>`), `the type ${type} is not allowed on <button>`),
    ).toBe(true);
  });

  it.each(['button', 'submit'])('lets <button type=%s> through', (type) => {
    expect(unsafeMarkupIn(dom(`<button type="${type}"></button>`))).toEqual([]);
  });

  it('allows target only as _blank on an anchor, with rel', () => {
    const link = (target: string) =>
      dom(`<a href="https://good.test" target="${target}" ${REL}>https://good.test</a>`);

    expect(unsafeMarkupIn(link('_blank'))).toEqual([]);
    expect(found(link('_self'), 'target is _blank on an anchor')).toBe(true);
    expect(found(link('_top'), 'target is _blank on an anchor')).toBe(true);
    expect(found(dom('<p target="_blank"></p>'), 'target is _blank on an anchor')).toBe(true);
  });

  it('allows rel only from noopener, noreferrer and nofollow', () => {
    const link = (rel: string) =>
      dom(`<a href="https://good.test" rel="${rel}">https://good.test</a>`);

    expect(unsafeMarkupIn(link('noopener noreferrer nofollow'))).toEqual([]);
    expect(found(link('noopener noreferrer opener'), 'rel holds only')).toBe(true);
    expect(found(link('noopener noreferrer me'), 'rel holds only')).toBe(true);
  });
});

describe('an anchor never stands inside a button, where what a click does is undefined', () => {
  const inside = `<p><button type="button"><a href="https://good.test" ${REL}>https://good.test</a></button></p>`;
  const beside = `<p><button type="button">Open</button> <a href="https://good.test" ${REL}>https://good.test</a></p>`;

  it('refuses an anchor in a button, even one that shows its destination', () => {
    expect(found(dom(inside), '<a> inside a <button>')).toBe(true);
  });

  it('refuses it deeper in the button, and in a heading that holds the button', () => {
    expect(
      found(
        dom(
          `<h2><button type="button"><span><a href="https://good.test" ${REL}>https://good.test</a></span></button></h2>`,
        ),
        '<a> inside a <button>',
      ),
    ).toBe(true);
  });

  it('accepts an anchor beside a button', () => {
    expect(unsafeMarkupIn(dom(beside))).toEqual([]);
  });
});

describe('V6: a link shows its destination as a whole word', () => {
  const link = (params: { href: string; shown: string }) =>
    dom(`<p><a href="${params.href}" ${REL}>${params.shown}</a></p>`);
  const DESTINATION = 'whose destination is not shown';

  it('accepts the exact destination, as the label or beside a label', () => {
    expect(
      unsafeMarkupIn(link({ href: 'https://good.test/a', shown: 'https://good.test/a' })),
    ).toEqual([]);
    expect(
      unsafeMarkupIn(
        dom(`<p><a href="https://good.test/a" ${REL}>Docs</a> &lt;https://good.test/a&gt;</p>`),
      ),
    ).toEqual([]);
  });

  it('accepts a host that differs in case, which is the same host', () => {
    expect(
      unsafeMarkupIn(link({ href: 'https://Good.Test/a', shown: 'https://good.test/a' })),
    ).toEqual([]);
    expect(
      unsafeMarkupIn(link({ href: 'https://good.test/a', shown: 'HTTPS://GOOD.TEST/a' })),
    ).toEqual([]);
  });

  it.each([
    ['https://good.test', 'https://good.test.evil.example'],
    ['https://good.test', 'https://evil.example/good.test'],
    ['https://good.test/a', 'https://good.test/b'],
    ['https://good.test/a', 'https://good.test/A'],
    ['https://good.test', 'good.test'],
    ['https://good.test/a', 'https://good.test/a/extra'],
  ])('refuses %s when the page shows %s', (href, shown) => {
    expect(found(link({ href, shown }), DESTINATION)).toBe(true);
  });

  it('refuses a link that shows nothing of where it goes', () => {
    expect(found(link({ href: 'https://good.test', shown: 'Docs' }), DESTINATION)).toBe(true);
  });

  it('shows a mailto address, and refuses a mailto that shows another or none', () => {
    expect(unsafeMarkupIn(link({ href: 'mailto:a@good.test', shown: 'a@good.test' }))).toEqual([]);
    expect(
      unsafeMarkupIn(link({ href: 'mailto:A@Good.test?subject=x', shown: 'a@good.test' })),
    ).toEqual([]);
    expect(found(link({ href: 'mailto:a@good.test', shown: 'b@good.test' }), DESTINATION)).toBe(
      true,
    );
    expect(found(link({ href: 'mailto:', shown: 'mail' }), DESTINATION)).toBe(true);
    expect(found(link({ href: 'mailto:', shown: '' }), DESTINATION)).toBe(true);
  });

  it('accepts the whole mailto form as the shown address, and no other address under it', () => {
    expect(
      unsafeMarkupIn(link({ href: 'mailto:a@good.test', shown: 'mailto:a@good.test' })),
    ).toEqual([]);
    expect(
      unsafeMarkupIn(link({ href: 'mailto:A@Good.test', shown: 'MAILTO:a@good.test' })),
    ).toEqual([]);
    expect(
      found(link({ href: 'mailto:a@good.test', shown: 'mailto:b@good.test' }), DESTINATION),
    ).toBe(true);
    expect(
      found(
        link({ href: 'mailto:a@good.test', shown: 'mailto:a@good.test.evil.test' }),
        DESTINATION,
      ),
    ).toBe(true);
  });

  it.each(['mailto:%E0%A4%A', 'mailto:%', 'mailto:a%zz@good.test', 'mailto:%E0%A4%A?subject=x'])(
    'reports a mailto that is not valid percent-encoding (%s) instead of throwing',
    (href) => {
      const root = link({ href, shown: 'a@good.test' });

      expect(() => unsafeMarkupIn(root)).not.toThrow();
      expect(found(root, DESTINATION)).toBe(true);
    },
  );

  it('keeps reporting the other problems of the page when one mailto is malformed', () => {
    const page = dom(
      `<p><a href="mailto:%" ${REL}>x</a></p><p style="color:red"></p><p><a href="https://good.test" ${REL}>Docs</a></p>`,
    );

    expect(found(page, 'style attribute on <p> is not allowed')).toBe(true);
    expect(unsafeMarkupIn(page).filter((line) => line.includes(DESTINATION))).toHaveLength(2);
  });

  it('shows an xn-- host as punycode: the lookalike it spells is not the destination', () => {
    const href = 'https://xn--pple-43d.test/';

    expect(unsafeMarkupIn(link({ href, shown: href }))).toEqual([]);
    expect(found(link({ href, shown: 'https://аpple.test/' }), DESTINATION)).toBe(true);
  });

  it('refuses an address that names a user, which makes the first host a decoy', () => {
    const href = 'https://good.test@evil.test';

    expect(found(link({ href, shown: href }), 'names a user (userinfo)')).toBe(true);
    expect(
      found(
        link({ href: 'https://u:p@good.test', shown: 'https://u:p@good.test' }),
        'names a user',
      ),
    ).toBe(true);
  });
});

describe('V11: small values are what they should be', () => {
  it.each(['en', 'en-GB', 'zh-Hant-TW', 'fil'])('accepts lang=%s', (value) => {
    expect(unsafeMarkupIn(dom(`<p lang="${value}"></p>`))).toEqual([]);
  });

  it.each(['x y', 'e', 'english', 'en_GB', '1234', 'en-', 'en;x'])('refuses lang=%s', (value) => {
    expect(found(dom(`<p lang="${value}"></p>`), 'it is not a language tag')).toBe(true);
  });

  it.each(['hidden', 'open'])('lets %s be a flag and nothing else', (name) => {
    expect(unsafeMarkupIn(dom(`<p ${name}></p>`))).toEqual([]);
    expect(unsafeMarkupIn(dom(`<p ${name}="${name}"></p>`))).toEqual([]);
    expect(found(dom(`<p ${name}="until-found"></p>`), 'is a flag')).toBe(true);
  });

  it('refuses scope, inputmode and decoding values off their lists', () => {
    expect(found(dom('<table><tr><th scope="x"></th></tr></table>'), 'scope is one of')).toBe(true);
    expect(found(dom('<input type="text" inputmode="x">'), 'inputmode is one of')).toBe(true);
    expect(found(dom('<img src="blob:x" decoding="sync">'), 'decoding is one of')).toBe(true);
  });

  it('checks the text attributes for hidden characters and nothing else', () => {
    expect(
      unsafeMarkupIn(dom('<input type="text" title="a <b>" alt="x" placeholder="Name: ***">')),
    ).toEqual([]);
  });
});
