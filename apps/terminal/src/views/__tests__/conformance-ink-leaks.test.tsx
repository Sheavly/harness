import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Fixture } from '@sheavly/ui-runtime/conformance/conformance.types';
import { conformanceFixtures } from '@sheavly/ui-runtime/testing/conformance-fixtures.fake';
import { liveFixtures } from '@sheavly/ui-runtime/testing/conformance-live.fake';

const injectionOfKit = conformanceFixtures().filter(({ name }) => name.startsWith('injection/'));

/** The kit has no injection fixture of a `code` view, whose rows the chat's highlighter paints: one more, drawn with the rest. */
const CODE_FIXTURE: Fixture = {
  name: 'injection/code-view',
  covers: ['code'],
  input: {
    kind: 'tree',
    root: {
      type: 'code',
      language: 'ts',
      title: 'a.ts',
      text: 'const a = "x"; // note\nlet b = 1;',
      highlight: [{ from: 2, to: 2 }],
    },
  },
  expect: { text: ['const'] },
};

const injection = [...injectionOfKit, CODE_FIXTURE];

/** Wire keys whose strings name a type, a tone or an id: a hostile value there is a refused component, not drawn text. */
const STRUCTURAL_KEYS = new Set(['type', 'id', 'key', 'gap', 'tone', 'state', 'dir', 'by', 'kind']);
const MORE_STRUCTURAL_KEYS = [
  'align',
  'ordered',
  'style',
  'level',
  'mode',
  'attachment',
  'language',
];

/** `value` with `payload` after every string that is text, so each view that draws one draws the payload too. */
function poisoned(params: { value: unknown; payload: string; key?: string }): unknown {
  const { value, payload, key = '' } = params;

  if (typeof value === 'string') {
    return STRUCTURAL_KEYS.has(key) || MORE_STRUCTURAL_KEYS.includes(key)
      ? value
      : `${value}${payload}`;
  }

  if (Array.isArray(value)) return value.map((item) => poisoned({ value: item, payload, key }));

  if (typeof value !== 'object' || value === null) return value;

  return Object.fromEntries(
    Object.entries(value).map(([name, item]) => [
      name,
      poisoned({ value: item, payload, key: name }),
    ]),
  );
}

/** Each tree fixture of the injection group, once for each hostile string of `LOOKALIKE_PAYLOADS`. */
function poisonedFixtures(payloads: Readonly<Record<string, string>>): Fixture[] {
  return injection.flatMap((fixture) => {
    const { input } = fixture;

    if (input.kind !== 'tree') return [];

    return Object.entries(payloads).map(([name, payload]) => ({
      ...fixture,
      name: `${fixture.name} + ${name}`,
      input: { kind: 'tree' as const, root: poisoned({ value: input.root, payload }) },
    }));
  });
}

/**
 * The raw frame of a fixture as Ink writes it on a terminal that shows colour. Ink reads its
 * colour support when it loads, so everything is loaded again with colour forced on.
 */
async function rawFramesWithColour(fixtures: Fixture[]) {
  vi.stubEnv('FORCE_COLOR', '3');
  vi.resetModules();

  const { mountInkRawWith } = await import('../testing/ink-mount.fake.js');
  const { withoutOwnEscapes } = await import('../testing/draw-view.fake.js');
  const { terminalCatalogue } = await import('../terminal-catalogue.utils.js');
  const { strayControls } = await import('../../markdown/testing/terminal-escapes.fake.js');
  const { strayLookalikes, linkedUrls } = await import('../testing/lookalike-characters.fake.js');
  const mount = mountInkRawWith({ catalogue: terminalCatalogue });

  return fixtures.map((fixture) => {
    const raw = mount(fixture).visibleText();
    const shown = withoutOwnEscapes(raw);

    return {
      name: fixture.name,
      raw,
      stray: strayControls(shown),
      lookalikes: [...strayLookalikes(shown), ...linkedUrls(raw).flatMap(strayLookalikes)],
    };
  });
}

/** The raw frame of each live fixture, once the mount has followed its sources, colour forced on. */
async function liveFramesWithColour() {
  vi.stubEnv('FORCE_COLOR', '3');
  vi.resetModules();

  const { mountInkRawWith } = await import('../testing/ink-mount.fake.js');
  const { withoutOwnEscapes } = await import('../testing/draw-view.fake.js');
  const { terminalCatalogue } = await import('../terminal-catalogue.utils.js');
  const { strayControls } = await import('../../markdown/testing/terminal-escapes.fake.js');
  const { strayLookalikes } = await import('../testing/lookalike-characters.fake.js');
  const mount = mountInkRawWith({ catalogue: terminalCatalogue });
  const frames: { name: string; raw: string; stray: string[]; lookalikes: string[] }[] = [];

  for (const fixture of liveFixtures()) {
    const mounted = mount(fixture);

    await mounted.settled?.();

    const raw = mounted.visibleText();
    const shown = withoutOwnEscapes(raw);

    mounted.unmount();
    frames.push({
      name: fixture.name,
      raw,
      stray: strayControls(shown),
      lookalikes: strayLookalikes(shown),
    });
  }

  return frames;
}

describe('the lines of a bound log through the whole Ink catalogue, colour forced on', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('leaves no control, bidi, zero-width or lookalike character, nor a colour a line asked for', async () => {
    const frames = await liveFramesWithColour();

    expect(frames.map(({ name }) => name)).toContain('source/node-output-escape-sequences');
    expect(frames.some(({ raw }) => raw.includes('red text'))).toBe(true);
    expect(frames.map(({ name, stray, lookalikes }) => ({ name, stray, lookalikes }))).toEqual(
      frames.map(({ name }) => ({ name, stray: [], lookalikes: [] })),
    );
    expect(frames.filter(({ raw }) => raw.includes('\u001b[31m'))).toEqual([]);
  });
});

describe('hostile strings through the whole Ink catalogue, colour forced on', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('has the injection fixtures of the kit to draw', () => {
    expect(injectionOfKit).toHaveLength(10);
    expect(injection.map(({ name }) => name)).toContain('injection/code-view');
  });

  it('draws in colour, so a leak is not hidden by a terminal that shows none', async () => {
    const frames = await rawFramesWithColour(injection);

    expect(frames.some(({ raw }) => raw.includes('\u001b['))).toBe(true);
  });

  it('leaves no control, bidi or zero-width character, nor an escape of anyone but ours, in any frame', async () => {
    const frames = await rawFramesWithColour(injection);

    expect(frames.map(({ name, stray }) => ({ name, stray }))).toEqual(
      injection.map(({ name }) => ({ name, stray: [] })),
    );
  });

  it('leaves no blank-drawing or lookalike character in any frame of the injection fixtures', async () => {
    const frames = await rawFramesWithColour(injection);

    expect(frames.flatMap(({ name, lookalikes }) => (lookalikes.length > 0 ? [name] : []))).toEqual(
      [],
    );
  });

  it('draws each class of character and a run of marks as text, through every injection fixture', async () => {
    const { LOOKALIKE_PAYLOADS } = await import('../testing/lookalike-characters.fake.js');
    const fixtures = poisonedFixtures(LOOKALIKE_PAYLOADS);
    const frames = await rawFramesWithColour(fixtures);

    expect(fixtures.length).toBeGreaterThan(Object.keys(LOOKALIKE_PAYLOADS).length * 5);
    expect(
      frames.flatMap(({ name, stray, lookalikes }) =>
        stray.length + lookalikes.length > 0 ? [{ name, stray, lookalikes }] : [],
      ),
    ).toEqual([]);
  });
});
