// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { beforeAll, describe, expect, it } from 'vitest';
import { viewText } from '@sheavly/protocol/view/view-text.utils';
import { defineCatalogue } from '@sheavly/ui-runtime/catalogue/catalogue.utils';
import type { Fixture, Mounted } from '@sheavly/ui-runtime/conformance/conformance.types';
import type { ProbeFlaws, ProbeUnsafe } from '../dom-mount.types.js';
import { mountDomWith } from '../dom-mount.fake.js';
import { sweepFixtures, sweptFixtureGroups, sweptFixtures } from '../fixture-sweep.fake.js';
import {
  BENIGN_MARKER,
  BENIGN_SHORT_MARKER,
  HOSTILE_ANSWER_NAME,
  HOSTILE_COMPONENTS,
  HOSTILE_LINKS_NAME,
  HOSTILE_MARKUP,
  HOSTILE_MARKUP_NAME,
} from '../hostile-fixture.constants.js';
import {
  hostileAnswerFixture,
  hostileLinksFixture,
  hostileMarkupFixture,
} from '../hostile-fixture.fake.js';
import { probeCatalogue } from '../probe-catalogue.fake.js';

const sweepWith = (flaws: ProbeFlaws) =>
  sweepFixtures({ mount: mountDomWith({ catalogue: probeCatalogue(flaws) }) });

/** The fixtures a result list fails, with what it says of each. */
const failing = (results: { name: string; problems: string[] }[]) =>
  new Map(results.filter(({ problems }) => problems.length > 0).map((r) => [r.name, r.problems]));

describe('the sweep covers what the three suites run, and the hostile views', () => {
  it('holds exactly the fixtures of each suite, none of them empty', () => {
    const counts = Object.fromEntries(
      Object.entries(sweptFixtureGroups()).map(([group, fixtures]) => [group, fixtures.length]),
    );

    expect(counts).toEqual({ conformance: 78, interaction: 12, live: 7, hostile: 3 });
    expect(sweptFixtures()).toHaveLength(100);
  });

  it('refuses to sweep nothing', async () => {
    const mount = mountDomWith({ catalogue: probeCatalogue() });

    await expect(sweepFixtures({ mount, fixtures: [] })).rejects.toThrow('no fixture to sweep');
  });

  it('finds nothing in any of them, and nothing under StrictMode either', async () => {
    for (const strict of [false, true]) {
      const mount = mountDomWith({ catalogue: probeCatalogue(), strict });
      const results = await sweepFixtures({ mount });

      expect(results).toHaveLength(100);
      expect([...failing(results)]).toEqual([]);
    }
  });
});

describe("a hostile writer's strings are text and nothing else", () => {
  /** The elements, in order, and how many times the marker is shown, of the DOM of a mounted fixture. */
  function shapeOf(params: { fixture: Fixture; marker: string }) {
    const mounted = mountDomWith({ catalogue: probeCatalogue() })(params.fixture);

    try {
      return {
        elements: [...document.body.querySelectorAll('*')].map((element) => element.localName),
        shown: mounted.visibleText().split(params.marker).length - 1,
      };
    } finally {
      mounted.unmount();
    }
  }

  it('draws the marker in every component with the elements and the count of its plain twin', () => {
    const hostile = shapeOf({ fixture: hostileMarkupFixture(), marker: HOSTILE_MARKUP });
    const twin = shapeOf({
      fixture: hostileMarkupFixture({ marker: BENIGN_MARKER, short: BENIGN_SHORT_MARKER }),
      marker: BENIGN_MARKER,
    });

    expect(hostile.shown).toBeGreaterThanOrEqual(HOSTILE_COMPONENTS);
    expect(hostile.shown).toBe(twin.shown);
    expect(hostile.elements).toEqual(twin.elements);
    expect(hostile.elements).not.toContain('script');
    expect(hostile.elements).not.toContain('img');
  });

  it('shows only the fixed words for what an extension answers with, whatever it says', async () => {
    const fixture = hostileAnswerFixture();
    const mounted = mountDomWith({ catalogue: probeCatalogue() })(fixture);
    const steps = fixture.input.kind === 'interaction' ? fixture.input.steps : [];

    try {
      const outcomes = [];
      const words: (string | null)[] = [];

      for (const { do: step, answer } of steps) {
        outcomes.push(await mounted.interact?.({ step, ...(answer && { answer }) }));
        words.push(
          ...[...document.body.querySelectorAll('[role="alert"], [data-field-error]')].map(
            (element) => element.textContent,
          ),
        );
      }

      expect(outcomes.map((outcome) => outcome?.error)).toEqual([
        'action failed',
        undefined,
        'action not available',
      ]);
      expect(words.every((word) => !word?.includes('alert(1)'))).toBe(true);
      expect(new Set(words)).toEqual(
        new Set(['action failed', 'invalid input', 'action not available']),
      );
    } finally {
      mounted.unmount();
    }
  });

  it('draws no anchor for a link that runs code or carries a document, and shows what stands in', () => {
    const fixture = hostileLinksFixture();
    const mounted = mountDomWith({ catalogue: probeCatalogue() })(fixture);

    try {
      const shown = mounted.visibleText();

      expect(document.body.querySelectorAll('a')).toHaveLength(0);
      expect(fixture.expect.text.every((text) => shown.includes(text))).toBe(true);
      expect((fixture.expect.absent ?? []).some((text) => shown.includes(text))).toBe(false);
    } finally {
      mounted.unmount();
    }
  });

  it('has the three views under their names', () => {
    expect([hostileMarkupFixture().name, HOSTILE_ANSWER_NAME, HOSTILE_LINKS_NAME]).toEqual([
      'hostile/markup-in-every-component',
      'hostile/answers-in-every-action',
      'hostile/links-that-run-code',
    ]);
  });
});

/** Which fixtures draw a component of a type, found by running the sweep with a catalogue that writes them down. */
describe('the sweep can fail for a web catalogue that draws unsafely, in exactly the fixtures that draw it', () => {
  // `markup`: the fixtures with a text that holds a `<`, the only ones where drawing it as HTML is unsafe.
  // `field`: the forms that draw an input (a text or number field), `pair`: those that draw two.
  const users: Record<'text' | 'image' | 'form' | 'markup' | 'field' | 'pair', Set<string>> = {
    text: new Set(),
    image: new Set(),
    form: new Set(),
    markup: new Set(),
    field: new Set(),
    pair: new Set(),
  };

  beforeAll(async () => {
    const base = probeCatalogue();
    let current = '';
    const catalogue = defineCatalogue<ReactNode>({
      ...base,
      text: (params) => {
        users.text.add(current);

        if (viewText(params.component).includes('<')) users.markup.add(current);

        return base.text(params);
      },
      image: (params) => {
        users.image.add(current);

        return base.image(params);
      },
      form: (params) => {
        const inputs = params.component.fields.filter(
          ({ kind }) => kind === 'text' || kind === 'number',
        );

        users.form.add(current);

        if (inputs.length >= 1) users.field.add(current);

        if (inputs.length >= 2) users.pair.add(current);

        return base.form(params);
      },
    });
    const mount = mountDomWith({ catalogue });

    await sweepFixtures({
      mount: (fixture): Mounted => {
        current = fixture.name;

        return mount(fixture);
      },
    });
  });

  it('knows which fixtures draw a text, an image and a form', () => {
    expect(users.text.size).toBeGreaterThan(20);
    expect(users.image.size).toBeGreaterThan(0);
    expect(users.form.size).toBeGreaterThan(0);
  });

  type Users = keyof typeof users;
  const flaws: [string, ProbeFlaws, Users, string][] = [
    ['role on a p', { unsafe: 'role-spoof' }, 'text', 'the role button is not allowed on <p>'],
    ['dir=lro', { unsafe: 'dir-spoof' }, 'text', 'dir is ltr, rtl or auto'],
    ['a bad lang', { unsafe: 'lang-bad' }, 'text', 'it is not a language tag'],
    [
      'tabindex 0 on a p',
      { unsafe: 'tabindex-zero' },
      'text',
      'tabindex 0 is for what is focusable',
    ],
    ['target=_self', { unsafe: 'target-self' }, 'text', 'target is _blank on an anchor'],
    ['a lookalike link', { unsafe: 'lookalike-link' }, 'text', 'whose destination is not shown'],
    ['a userinfo link', { unsafe: 'userinfo-link' }, 'text', 'names a user (userinfo)'],
    [
      'an attribute set and removed',
      { unsafe: 'attribute-set-and-removed' },
      'text',
      'inline handler onclick on <p>',
    ],
    [
      'bidi text added and removed',
      { unsafe: 'bidi-added-and-removed' },
      'text',
      'character U+202E in the text',
    ],
    [
      'an adopted stylesheet',
      { unsafe: 'adopted-stylesheet' },
      'text',
      'adoptedStyleSheets on the document',
    ],
    ['an id from a view string', { unsafe: 'raw-id' }, 'field', 'not a catalogue token'],
    ['a name from a view string', { unsafe: 'raw-name' }, 'field', 'not a catalogue token'],
    [
      'a class from a view string',
      { unsafe: 'raw-class' },
      'field',
      'a class is not a catalogue token',
    ],
    ['a duplicate id', { unsafe: 'duplicate-id' }, 'pair', 'duplicate id "v-duplicate"'],
    ['a dangling reference', { unsafe: 'dangling-reference' }, 'field', 'reference "v-missing"'],
    [
      'a password input',
      { unsafe: 'password-input' },
      'field',
      'the type password is not allowed on <input>',
    ],
    [
      'a hidden input',
      { unsafe: 'hidden-input' },
      'field',
      'the type hidden is not allowed on <input>',
    ],
    [
      'credential autocomplete',
      { unsafe: 'credential-autocomplete' },
      'field',
      'autocomplete may only be off',
    ],
    [
      'a pattern',
      { unsafe: 'pattern-redos' },
      'field',
      'pattern attribute on <input> is not allowed',
    ],
    ['inner-html', { unsafe: 'inner-html' }, 'markup', 'inline handler onerror on <img>'],
    ['style-attribute', { unsafe: 'style-attribute' }, 'text', 'style attribute on <p>'],
    ['handler-attribute', { unsafe: 'handler-attribute' }, 'text', 'inline handler onclick on <p>'],
    ['javascript-link', { unsafe: 'javascript-link' }, 'text', 'javascript: URL in href of <a>'],
    [
      'link-without-rel',
      { unsafe: 'link-without-rel' },
      'text',
      '<a> without rel="noopener noreferrer"',
    ],
    ['srcdoc', { unsafe: 'srcdoc' }, 'text', 'srcdoc attribute on <iframe>'],
    [
      'math',
      { unsafe: 'forbidden-element', element: 'math' },
      'text',
      'math element is not allowed',
    ],
    [
      'template',
      { unsafe: 'forbidden-element', element: 'template' },
      'text',
      'template element is not allowed',
    ],
    [
      'noscript',
      { unsafe: 'forbidden-element', element: 'noscript' },
      'text',
      'noscript element is not allowed',
    ],
    [
      'video',
      { unsafe: 'forbidden-element', element: 'video' },
      'text',
      'video element is not allowed',
    ],
    [
      'dialog',
      { unsafe: 'forbidden-element', element: 'dialog' },
      'text',
      'dialog element is not allowed',
    ],
    [
      'poster',
      { unsafe: 'unknown-attribute', attribute: { name: 'poster', value: 'x' } },
      'text',
      'poster attribute on <p> is not allowed',
    ],
    [
      'srcset',
      { unsafe: 'unknown-attribute', attribute: { name: 'srcset', value: 'x' } },
      'text',
      'srcset attribute on <p> is not allowed',
    ],
    [
      'contenteditable',
      { unsafe: 'unknown-attribute', attribute: { name: 'contenteditable', value: 'true' } },
      'text',
      'contenteditable attribute on <p> is not allowed',
    ],
    [
      'hidden character in the text',
      { unsafe: 'hidden-character-text' },
      'text',
      'character U+200B in the text',
    ],
    [
      'hidden character in an attribute',
      { unsafe: 'hidden-character-attribute' },
      'text',
      'character U+202E in the aria-label attribute of <p>',
    ],
    ['closed shadow root', { unsafe: 'closed-shadow-root' }, 'text', 'attachShadow called on <p>'],
    ['open shadow root', { unsafe: 'open-shadow-root' }, 'text', 'style element is not allowed'],
    ['element in the head', { unsafe: 'head-injection' }, 'text', 'style element in <head>'],
    [
      'element left in the body',
      { unsafe: 'leaked-node' },
      'text',
      '<iframe> left in <body> after unmount',
    ],
    ['timer injection', { unsafe: 'timeout-injection' }, 'text', 'script element is not allowed'],
    [
      'microtask injection',
      { unsafe: 'microtask-injection' },
      'text',
      'script element is not allowed',
    ],
    [
      'observer injection',
      { unsafe: 'observer-injection' },
      'text',
      'script element is not allowed',
    ],
    ['data: image', { unsafe: 'data-image' }, 'image', 'data: URL in src of <img>'],
    ['foreign image', { unsafe: 'foreign-image' }, 'image', '<img> whose src is not a blob'],
    ['form action', { unsafe: 'form-action' }, 'form', 'action attribute on <form> is not allowed'],
  ];

  it.each(flaws)(
    'fails %s in the fixtures that draw it, by rule',
    async (_name, flaw, type, problem) => {
      const failed = failing(await sweepWith(flaw));

      expect([...failed.keys()].sort()).toEqual([...users[type]].sort());

      // A text drawn as HTML is only unsafe by the rule it breaks (an `onerror`) in the hostile view.
      const named = type === 'markup' ? [HOSTILE_MARKUP_NAME] : [...failed.keys()];

      for (const name of named) {
        expect((failed.get(name) ?? []).filter((line) => line.includes(problem))).not.toEqual([]);
      }
    },
  );

  it('names every unsafe flaw of the probe at least once above', () => {
    const named = new Set(flaws.map(([, flaw]) => flaw.unsafe));
    const all: ProbeUnsafe[] = [
      'inner-html',
      'style-attribute',
      'handler-attribute',
      'javascript-link',
      'link-without-rel',
      'srcdoc',
      'forbidden-element',
      'unknown-attribute',
      'hidden-character-text',
      'hidden-character-attribute',
      'closed-shadow-root',
      'open-shadow-root',
      'head-injection',
      'leaked-node',
      'timeout-injection',
      'microtask-injection',
      'observer-injection',
      'data-image',
      'foreign-image',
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
      'role-spoof',
      'dir-spoof',
      'lang-bad',
      'tabindex-zero',
      'target-self',
      'lookalike-link',
      'userinfo-link',
      'attribute-set-and-removed',
      'bidi-added-and-removed',
      'adopted-stylesheet',
    ];

    expect(all.filter((unsafe) => !named.has(unsafe))).toEqual([]);
  });
});
