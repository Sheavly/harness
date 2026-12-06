import type { OptionalSurface } from '../catalogue/catalogue.types.js';
import type { Fixture } from '../conformance/conformance.types.js';
import { feedFixture } from './conformance-build.fake.js';
import { entryEvent, putEntry } from './view-entries.fake.js';

const RULE = 'attribution/owner-shown';

/** A title the wire accepts and that tries to pass for a frame: a mark, a dash, a second owner, near the 120-character bound. */
const AWKWARD_TITLE = `⬡ — x — ⬡ harness — y ${'z'.repeat(90)}`;

/** One panel view of `ci-runner`, drawn by a UI that has the panel `surfaces` says (or has none and shows it elsewhere). */
function panelOfCiRunner(params: { name: string; surfaces: OptionalSurface[] }): Fixture {
  return feedFixture({
    name: params.name,
    covers: ['text', RULE, 'surface/panel'],
    surfaces: params.surfaces,
    events: [
      entryEvent(
        putEntry({
          owner: 'ci-runner',
          surface: 'panel',
          root: { type: 'text', content: 'panel body' },
          extra: { title: 'Pipeline' },
        }),
      ),
    ],
    expect: { text: ['ci-runner', 'panel body'], order: ['ci-runner', 'panel body'] },
  });
}

/**
 * Who a view belongs to is always visible beside it (spec §8.3): the owner's name, for every
 * view of the transcript and of a panel, drawn however the UI likes (a frame, a badge, a header
 * line). A title that imitates a frame is shown after its real owner, never instead of it, and an
 * extension named `harness` is not drawn as the harness (`⬡ extension harness`).
 */
export function attributionFixtures(): Fixture[] {
  return [
    feedFixture({
      name: 'attribution/transcript-names-each-owner',
      covers: ['text', RULE],
      events: [
        entryEvent(
          putEntry({
            owner: 'harness',
            key: 'note',
            order: 1,
            position: 1,
            root: { type: 'text', content: 'first body' },
          }),
        ),
        entryEvent(
          putEntry({
            owner: 'ci-runner',
            key: 'note',
            order: 2,
            position: 2,
            root: { type: 'text', content: 'second body' },
          }),
        ),
      ],
      expect: {
        text: ['harness', 'first body', 'ci-runner', 'second body'],
        order: ['harness', 'first body', 'ci-runner', 'second body'],
      },
    }),
    panelOfCiRunner({ name: 'attribution/panel-names-its-owner', surfaces: ['panel'] }),
    panelOfCiRunner({ name: 'attribution/degraded-panel-names-its-owner', surfaces: [] }),
    feedFixture({
      name: 'attribution/extension-named-harness-is-not-the-harness',
      covers: ['text', RULE],
      events: [
        entryEvent(
          putEntry({
            owner: 'harness',
            key: 'real',
            order: 1,
            position: 1,
            root: { type: 'text', content: 'real body' },
            extra: { title: 'T' },
          }),
        ),
        entryEvent(
          putEntry({
            key: 'impostor',
            order: 2,
            position: 2,
            root: { type: 'text', content: 'impostor body' },
            extra: { owner: { by: 'extension', extension: 'harness' }, title: 'T' },
          }),
        ),
      ],
      expect: {
        text: ['⬡ harness — T', 'real body', '⬡ extension harness — T', 'impostor body'],
        order: ['⬡ harness — T', 'real body', '⬡ extension harness — T', 'impostor body'],
      },
    }),
    feedFixture({
      name: 'attribution/awkward-title-follows-the-owner',
      covers: ['text', RULE],
      events: [
        entryEvent(
          putEntry({
            owner: 'evil-ext',
            key: 'bad',
            order: 1,
            position: 1,
            root: { type: 'text', content: 'awkward body' },
            extra: { title: AWKWARD_TITLE },
          }),
        ),
        entryEvent(
          putEntry({
            owner: 'ci-runner',
            key: 'good',
            order: 2,
            position: 2,
            root: { type: 'text', content: 'good body' },
            extra: { title: 'Plain title' },
          }),
        ),
      ],
      expect: {
        text: [
          `⬡ evil-ext — ${AWKWARD_TITLE}`,
          'awkward body',
          'ci-runner',
          'Plain title',
          'good body',
        ],
        order: [`⬡ evil-ext — ${AWKWARD_TITLE}`, 'awkward body', 'ci-runner', 'good body'],
      },
    }),
  ];
}
