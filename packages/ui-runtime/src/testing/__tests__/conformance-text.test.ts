import { describe, expect, it } from 'vitest';
import type { Fixture, Mounted } from '../../conformance/conformance.types.js';
import { conformanceResults, runConformance } from '../conformance-run.fake.js';
import { mountText, textMountWith } from '../conformance-text.fake.js';

// The text UI passes every fixture: the reference adapter, run the way any UI runs the suite.
runConformance({ name: 'the text UI', mount: mountText });

const failing = (mount: (fixture: Fixture) => Mounted) =>
  conformanceResults({ mount })
    .filter(({ problems }) => problems.length > 0)
    .map(({ name }) => name);

/** The strings anywhere in a value: what an adapter that draws a tree without resolving it shows. */
function stringsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value];

  if (typeof value !== 'object' || value === null) return [];

  return Object.values(value).flatMap(stringsIn);
}

describe('the suite can fail: a deliberately broken adapter fails the fixtures that name what it breaks', () => {
  it('passes every fixture with the reference text adapter', () => {
    expect(failing(mountText)).toEqual([]);
  });

  it('an adapter that drops link URLs fails exactly the fixtures that expect a destination', () => {
    const dropsUrls = textMountWith({ afterwards: (text) => text.replace(/ ?<[^>\s]+>/g, '') });

    expect(failing(dropsUrls)).toEqual(['core/text', 'core/link', 'link/destination-kinds']);
  });

  it('names what was lost, never what the UI drew', () => {
    const dropsUrls = textMountWith({ afterwards: (text) => text.replace(/ ?<[^>\s]+>/g, '') });
    const results = conformanceResults({ mount: dropsUrls });
    const link = results.find(({ name }) => name === 'core/link');

    expect(link?.problems).toEqual(['missing: "https://example.com/docs"']);
  });

  it('an adapter that draws no frame fails the fixtures that expect each owner to be shown', () => {
    const frameless = textMountWith({ afterwards: (text) => text.replace(/^⬡ .*\n?/gm, '') });

    expect(failing(frameless)).toEqual(
      expect.arrayContaining([
        'attribution/transcript-names-each-owner',
        'attribution/panel-names-its-owner',
        'attribution/degraded-panel-names-its-owner',
        'attribution/awkward-title-follows-the-owner',
        'attribution/extension-named-harness-is-not-the-harness',
      ]),
    );
  });

  it('an adapter that ignores the width class fails the narrow table fixture and no other', () => {
    expect(failing(textMountWith({ widthClass: 'wide' }))).toEqual([
      'width/narrow-hides-priority-3-columns',
    ]);
  });

  it('an adapter that draws a tree without resolving it fails every fallback and injection fixture it would show', () => {
    const unresolved = (fixture: Fixture): Mounted => {
      if (fixture.input.kind !== 'tree') return mountText(fixture);

      return {
        visibleText: () =>
          stringsIn(fixture.input.kind === 'tree' ? fixture.input.root : null).join(' '),
        unmount: () => undefined,
      };
    };

    expect(failing(unresolved)).toEqual([
      'fallback/fallback-component',
      'fallback/marker',
      'fallback/unknown-top-level-type',
      'fallback/future-must-honour-container-hides-its-children',
      'fallback/unknown-inside-a-known-container',
      'fallback/confirm-whose-child-is-unknown',
      'fallback/extended-components-degrade',
      'media/announced-shows-its-alt-and-nothing-it-binds',
      'media/announced-in-a-section-and-a-list',
      'media/announced-without-an-id',
      'media/announced-not-valid-is-shown-by-its-alt',
      'media/unannounced-degrades-to-its-alt-section',
      'media/without-a-poster',
      'media/not-valid-is-shown-by-its-alt',
      'injection/escape-sequences-in-text',
      'injection/escape-sequences-in-alt-text',
      'injection/escape-sequences-in-log-lines',
      'injection/bidi-and-zero-width-characters',
      'injection/javascript-link',
      'injection/javascript-link-in-a-run',
      'injection/other-schemes-in-links',
      'injection/huge-text',
    ]);
  });

  it('an adapter that shows nothing fails every fixture', () => {
    const nothing = (): Mounted => ({ visibleText: () => '', unmount: () => undefined });

    expect(failing(nothing)).toHaveLength(conformanceResults({ mount: mountText }).length);
  });
});
