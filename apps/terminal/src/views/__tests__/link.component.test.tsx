import {
  getCapabilities,
  resetCapabilitiesCache,
  setCapabilities,
  setCapabilityOverrides,
} from '@earendil-works/pi-tui';
import { afterEach, describe, expect, it } from 'vitest';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { linkTargetSchema } from '@sheavly/protocol/view/view.validator';
import { linkDestination, openableUrl } from '../../links/link-target.utils.js';
import { LinkView } from '../link.component.js';
import { TextView } from '../text.component.js';
import { drawRaw, drawRows } from '../testing/draw-view.fake.js';

type Link = ViewComponentOf<'link'>;
type Target = Link['to'];

/** A URL target as written, not as the schema would let it through: a view that skipped the schema may hold any. */
function urlTarget(url: string): Target {
  return { url };
}

const URL_TARGET = urlTarget('https://example.com/docs');
const OSC8_OPEN = '\u001b]8;;https://example.com/docs\u001b\\';

/** One of every kind of target the schema allows, with what must be shown for it. */
const TARGETS: { name: string; to: Target; destination: string }[] = [
  { name: 'url', to: URL_TARGET, destination: 'https://example.com/docs' },
  {
    name: 'mailto url',
    to: linkTargetSchema.parse({ url: 'mailto:a@example.com' }),
    destination: 'mailto:a@example.com',
  },
  {
    name: 'attachment',
    to: linkTargetSchema.parse({ attachment: '0b9f3b0e-1c2d-4e5f-8a9b-0c1d2e3f4a5b' }),
    destination: 'attachment:0b9f3b0e-1c2d-4e5f-8a9b-0c1d2e3f4a5b',
  },
  { name: 'node', to: linkTargetSchema.parse({ node: 'n-12' }), destination: 'node:n-12' },
  {
    name: 'view',
    to: linkTargetSchema.parse({ view: 'build.status' }),
    destination: 'view:build.status',
  },
];

function terminalWithLinks(hyperlinks: boolean): void {
  setCapabilities({ images: null, trueColor: true, hyperlinks });
}

function drawLink(params: { to: Target; label?: string; columns?: number }) {
  const { to, label, columns = 80 } = params;
  const component: Link = { type: 'link', to, ...(label !== undefined && { label }) };

  return drawRows({ node: <LinkView component={component} />, columns });
}

afterEach(() => {
  setCapabilityOverrides({});
  resetCapabilitiesCache();
});

describe('LinkView', () => {
  it.each(TARGETS)(
    'shows the destination of a $name target, with and without a label',
    (target) => {
      terminalWithLinks(true);

      expect(drawLink({ to: target.to }).join(' ')).toContain(target.destination);
      expect(drawLink({ to: target.to, label: 'Open it' })).toEqual([
        `Open it <${target.destination}>`,
      ]);
    },
  );

  it('draws the destination once when the label is the destination', () => {
    expect(drawLink({ to: URL_TARGET, label: 'https://example.com/docs' })).toEqual([
      'https://example.com/docs',
    ]);
  });

  it('shows a misleading label together with where the link really goes', () => {
    const rows = drawLink({
      to: urlTarget('https://evil.example/login'),
      label: 'https://bank.example',
    });

    expect(rows).toEqual(['https://bank.example <https://evil.example/login>']);
  });

  it.each(['javascript:alert(1)', 'JavaScript:alert(1)', 'data:text/html,x', 'file:///etc/passwd'])(
    'draws a %s destination as text only, with no OSC 8 link',
    (url) => {
      terminalWithLinks(true);

      const raw = drawRaw({
        node: <LinkView component={{ type: 'link', to: urlTarget(url), label: 'click' }} />,
        columns: 80,
      });

      expect(raw).not.toContain('\u001b]8');
      expect(raw).toContain(`<${url}>`);
      expect(openableUrl(urlTarget(url))).toBeUndefined();
    },
  );

  it('draws a URL with a control character as text, escaped, never as a link', () => {
    terminalWithLinks(true);

    const url = 'https://example.com/\u0007x\u001b]8;;https://evil.example\u001b\\';
    const raw = drawRaw({
      node: <LinkView component={{ type: 'link', to: urlTarget(url), label: 'go' }} />,
      columns: 120,
    });

    expect(raw).not.toContain('\u001b]8');
    expect(raw).toContain('\\u0007');
  });

  it.each([
    ['a Hangul filler', 'https://example.com/\u3164'],
    ['a Braille blank', 'https://example.com/a\u2800b'],
    ['a grapheme joiner', 'https://example.com/a\u034Fb'],
    ['a private-use character', 'https://example.com/\uE000'],
    ['an unassigned character', 'https://example.com/\u0378'],
    ['a variation selector', 'https://example.com/a\uFE00'],
    ['a no-break space', 'https://example.com/\u00A0x'],
    ['three combining marks', `https://example.com/a${'\u0301'.repeat(3)}`],
    ['a lone high surrogate', 'https://example.com/a\uD800b'],
    ['a lone low surrogate', 'https://example.com/a\uDC00'],
    ['an object replacement character', 'https://example.com/a\uFFFCb'],
  ])('does not open a URL with %s, which its visible destination would hide', (_name, url) => {
    terminalWithLinks(true);

    const raw = drawRaw({
      node: <LinkView component={{ type: 'link', to: urlTarget(url), label: 'go' }} />,
      columns: 120,
    });

    expect(openableUrl(urlTarget(url))).toBeUndefined();
    expect(raw).not.toContain('\u001b]8');
  });

  it('refuses a URL over 4000 characters in openableUrl itself, and opens one of exactly 4000', () => {
    const exact = `https://example.com/${'a'.repeat(3980)}`;
    const long = `https://example.com/${'a'.repeat(3994)}`;

    expect(long).toHaveLength(4014);
    expect(openableUrl(urlTarget(long))).toBeUndefined();
    expect(openableUrl(urlTarget(exact))).toBe(exact);
  });

  it('still opens a URL of ordinary international text', () => {
    for (const url of ['https://example.com/caf\u00E9', 'https://example.com/e\u0301\u0302']) {
      expect(openableUrl(urlTarget(url))).toBe(url);
    }
  });

  it('keeps both label and destination whole at narrow widths', () => {
    const rows = drawLink({ to: URL_TARGET, label: 'The documentation', columns: 20 });
    const text = rows.join('').replace(/\s/g, '');

    expect(text).toContain('Thedocumentation');
    expect(text).toContain('<https://example.com/docs>');
  });

  it('draws a destination that looks like another site as the text it is', () => {
    const rows = drawLink({
      to: urlTarget('https://example.com@evil.example/'),
      label: 'example.com',
    });

    expect(rows).toEqual(['example.com <https://example.com@evil.example/>']);
  });
});

describe('OSC 8 links', () => {
  it('are emitted for a URL target when the terminal opens links, around the label', () => {
    terminalWithLinks(true);

    const raw = drawRaw({
      node: <LinkView component={{ type: 'link', to: URL_TARGET, label: 'docs' }} />,
      columns: 80,
    });

    expect(getCapabilities().hyperlinks).toBe(true);
    expect(raw).toContain(`${OSC8_OPEN}docs`);
    expect(raw).toContain('\u001b]8;;\u001b\\');
  });

  it('are not emitted when the terminal does not open links', () => {
    terminalWithLinks(false);

    const raw = drawRaw({
      node: <LinkView component={{ type: 'link', to: URL_TARGET, label: 'docs' }} />,
      columns: 80,
    });

    expect(raw).not.toContain('\u001b]8');
    expect(raw).toContain('<https://example.com/docs>');
  });

  it('are not emitted for a URL its shown destination would cut, so what is read is what opens', () => {
    terminalWithLinks(true);

    const url = `https://example.com/${'a'.repeat(5000)}`;
    const raw = drawRaw({
      node: <LinkView component={{ type: 'link', to: urlTarget(url), label: 'docs' }} />,
      columns: 120,
    });
    const shown = raw.replaceAll('\n', '');

    expect(raw).not.toContain('\u001b]8');
    expect(shown).toContain('…>');
    expect(shown).not.toContain(url);
  });

  it('are emitted for a URL of exactly the most characters a destination shows', () => {
    terminalWithLinks(true);

    const url = `https://example.com/${'a'.repeat(3980)}`;
    const raw = drawRaw({
      node: <LinkView component={{ type: 'link', to: urlTarget(url), label: 'docs' }} />,
      columns: 120,
    });

    expect(url).toHaveLength(4000);
    expect(raw).toContain(`\u001b]8;;${url}\u001b\\`);
  });

  it.each(TARGETS.filter(({ to }) => !('url' in to)))(
    'are never emitted for a $name target',
    ({ to }) => {
      terminalWithLinks(true);

      expect(
        drawRaw({ node: <LinkView component={{ type: 'link', to }} />, columns: 80 }),
      ).not.toContain('\u001b]8');
    },
  );

  it('are emitted for a run with a URL destination only when the terminal opens links', () => {
    const node = (
      <TextView component={{ type: 'text', content: [{ text: 'docs', href: URL_TARGET }] }} />
    );

    terminalWithLinks(true);
    expect(drawRaw({ node, columns: 80 })).toContain(OSC8_OPEN);

    terminalWithLinks(false);
    expect(drawRaw({ node, columns: 80 })).not.toContain('\u001b]8');
  });
});

describe('linkDestination', () => {
  it.each(TARGETS)('names a $name target', ({ to, destination }) => {
    expect(linkDestination(to)).toBe(destination);
  });
});
