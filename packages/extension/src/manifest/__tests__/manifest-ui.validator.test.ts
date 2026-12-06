import { describe, expect, it } from 'vitest';
import { extensionManifestSchema } from '../manifest.validator.js';

/** Each problem of `input` as `<path>: <message>`; none when it is a valid manifest. */
const found = (input: unknown): string[] =>
  extensionManifestSchema
    .safeParse(input)
    .error?.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`) ?? [];

const declared = { views: ['tests.run'], surfaces: ['transcript'] };

describe('the ui section', () => {
  it('defaults to nothing declared, so an extension that says nothing can show nothing', () => {
    const parsed = extensionManifestSchema.parse({ name: 'tests' });

    expect(parsed.ui).toEqual({ views: [], surfaces: [], streams: [], proposed: [] });
  });

  it('accepts view kinds, surfaces, streams and proposed components', () => {
    expect(
      found({
        name: 'tests',
        ui: {
          views: ['tests.run', 'tests.summary'],
          surfaces: ['transcript', 'status', 'panel', 'notification'],
          streams: ['tests.page'],
          proposed: ['media', 'chart'],
        },
      }),
    ).toEqual([]);
  });

  it('refuses an unknown key, so a typo does not declare nothing', () => {
    expect(found({ name: 'tests', ui: { ...declared, view: ['tests.x'] } })).not.toEqual([]);
  });

  it.each(['run', 'Tests.run', 'tests.Run', 'tests.run.deep', 'tests.', 'tests run', ''])(
    'refuses the view kind %j, which is not <extension>.<name>',
    (kind) => {
      expect(found({ name: 'tests', ui: { views: [kind], surfaces: ['panel'] } })).not.toEqual([]);
    },
  );

  it('refuses a view kind or a stream outside the extension’s own namespace', () => {
    expect(
      found({ name: 'tests', ui: { ...declared, views: ['other.run'], streams: ['other.page'] } }),
    ).toEqual([
      'ui.views.0: "other.run" must start with "tests."',
      'ui.streams.0: "other.page" must start with "tests."',
    ]);
  });

  it('refuses a surface that is not one of the four', () => {
    expect(found({ name: 'tests', ui: { surfaces: ['prompt'] } })).not.toEqual([]);
    expect(found({ name: 'tests', ui: { surfaces: ['Panel'] } })).not.toEqual([]);
  });

  it('refuses a proposed component that is not in the catalogue’s extended set', () => {
    expect(found({ name: 'tests', ui: { proposed: ['stack'] } })).not.toEqual([]);
    expect(found({ name: 'tests', ui: { proposed: ['no-such'] } })).not.toEqual([]);
  });

  it('refuses a name listed twice in each list, at the repeat', () => {
    expect(
      found({
        name: 'tests',
        ui: {
          views: ['tests.run', 'tests.run'],
          surfaces: ['panel', 'panel'],
          streams: ['tests.page', 'tests.page'],
          proposed: ['media', 'media'],
        },
      }),
    ).toEqual([
      'ui.views.1: "tests.run" is listed twice',
      'ui.surfaces.1: "panel" is listed twice',
      'ui.streams.1: "tests.page" is listed twice',
      'ui.proposed.1: "media" is listed twice',
    ]);
  });

  it.each([
    ['emits.events', { emits: { events: ['tests.run'] } }],
    ['emits.entries', { emits: { entries: ['tests.run'] } }],
    ['attachmentTypes', { attachmentTypes: ['tests.run'] }],
    ['workKinds', { workKinds: ['tests.run'] }],
  ])('refuses a view kind that is also declared in %s', (field, other) => {
    expect(found({ name: 'tests', ...other, ui: declared })).toEqual([
      `ui.views.0: "tests.run" is also declared in ${field}: a view kind names only a view`,
    ]);
  });

  it('refuses view kinds with no surface to put them on', () => {
    expect(found({ name: 'tests', ui: { views: ['tests.run'] } })).toEqual([
      'ui.surfaces: ui.views declares view kinds but ui.surfaces is empty: no view could be put',
    ]);
  });

  it('refuses more entries than a list may hold and a name past the name cap', () => {
    const many = Array.from({ length: 1001 }, (_, index) => `tests.v${String(index)}`);

    expect(found({ name: 'tests', ui: { views: many, surfaces: ['panel'] } })).not.toEqual([]);
    expect(
      found({ name: 'tests', ui: { views: [`tests.${'a'.repeat(200)}`], surfaces: ['panel'] } }),
    ).not.toEqual([]);
  });

  it('does not echo a control character a kind holds', () => {
    const messages = found({
      name: 'tests',
      ui: { views: ['other.\u001b[31mx'], surfaces: ['panel'] },
    }).join('\n');

    expect(messages).not.toContain('\u001b');
  });
});
