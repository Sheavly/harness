import { EXTENDED_COMPONENT_TYPES } from '@sheavly/protocol/view/component.constants';
import type { Fixture } from '../conformance/conformance.types.js';
import { feedFixture, rootStack, textWithId, treeFixture } from './conformance-build.fake.js';
import {
  entryEvent,
  patchEntry,
  putEntry,
  snapshotEvent,
  snapshotView,
} from './view-entries.fake.js';

const DELETE_BUTTON = {
  type: 'button',
  id: 'delete',
  label: 'Delete everything',
  action: { name: 'delete' },
};

/** A future must-honour container: a type this version does not know, holding a gate. */
const GATE = { type: 'gate', id: 'gate', children: [DELETE_BUTTON] };

/**
 * What a newer writer's view does on the way in: the protocol keeps a component of a type it does
 * not know where a container holds components, so the view is held (from a snapshot, a put and a
 * patch alike) and what reaches the UI is what stands in for it, never the type, never its children.
 */
function feedFallbackFixtures(): Fixture[] {
  const before = { type: 'text', content: 'before' };
  const after = { type: 'text', content: 'after' };
  const chart = {
    type: 'future-chart',
    id: 'chart',
    alt: 'a chart of the builds',
    children: [{ type: 'text', content: 'hidden series' }],
  };

  return [
    feedFixture({
      name: 'fallback/feed-snapshot-holds-a-future-component',
      covers: ['stack', 'text', 'fallback/alt', 'snapshot/replace'],
      events: [
        snapshotEvent({
          views: [snapshotView({ root: { type: 'stack', children: [before, chart, after] } })],
        }),
      ],
      expect: {
        text: ['before', 'a chart of the builds', 'after'],
        order: ['before', 'a chart of the builds', 'after'],
        absent: ['hidden series', 'future-chart'],
      },
    }),
    feedFixture({
      name: 'fallback/feed-snapshot-holds-a-future-must-honour-container',
      covers: ['stack', 'text', 'button', 'fallback/children-hidden', 'snapshot/replace'],
      events: [
        snapshotEvent({
          views: [snapshotView({ root: { type: 'stack', children: [before, GATE, after] } })],
        }),
      ],
      expect: {
        text: ['before', 'gate not shown', 'after'],
        order: ['before', 'gate not shown', 'after'],
        absent: ['Delete everything'],
      },
    }),
    feedFixture({
      name: 'fallback/feed-put-holds-a-future-component-with-a-fallback',
      covers: ['stack', 'text', 'fallback/fallback'],
      events: [
        entryEvent(
          putEntry({
            root: {
              type: 'stack',
              children: [
                {
                  type: 'future-meter',
                  alt: 'ignored alt',
                  fallback: { type: 'text', content: 'a meter, as text' },
                  children: [{ type: 'text', content: 'hidden reading' }],
                },
                after,
              ],
            },
          }),
        ),
      ],
      expect: {
        text: ['a meter, as text', 'after'],
        absent: ['ignored alt', 'hidden reading'],
      },
    }),
    feedFixture({
      name: 'fallback/feed-patch-brings-a-future-component-into-a-held-view',
      covers: ['stack', 'text', 'fallback/children-hidden', 'patch/replace'],
      events: [
        entryEvent(
          putEntry({
            root: rootStack([before, textWithId({ id: 'slot', content: 'old content' })]),
          }),
        ),
        entryEvent(
          patchEntry({
            rev: 2,
            ops: [{ op: 'replace', id: 'slot', with: { ...GATE, id: 'slot' } }],
          }),
        ),
      ],
      expect: {
        text: ['before', 'gate not shown'],
        order: ['before', 'gate not shown'],
        absent: ['old content', 'Delete everything'],
      },
    }),
    feedFixture({
      name: 'fallback/feed-update-with-a-future-component-replaces-the-held-content',
      covers: ['text', 'fallback/marker', 'patch/replace'],
      events: [
        entryEvent(putEntry({ root: { type: 'text', content: 'held content' } })),
        entryEvent(putEntry({ rev: 2, root: { type: 'sparkline' } })),
      ],
      expect: { text: ['sparkline not shown'], absent: ['held content'] },
    }),
  ];
}

/**
 * Components a UI does not draw reach it as what stands in for them (spec §9.3), and never its
 * children: an unknown container may be gated by semantics the UI does not know.
 */
export function fallbackFixtures(): Fixture[] {
  return [
    ...feedFallbackFixtures(),
    treeFixture({
      name: 'fallback/alt-text',
      covers: ['text', 'fallback/alt'],
      root: { type: 'sparkline', alt: 'a rising line' },
      expect: { text: ['a rising line'] },
    }),
    treeFixture({
      name: 'fallback/fallback-component',
      covers: ['text', 'fallback/fallback'],
      root: {
        type: 'sparkline',
        alt: 'ignored alt',
        fallback: { type: 'text', content: 'fallback content' },
      },
      expect: { text: ['fallback content'], absent: ['ignored alt'] },
    }),
    treeFixture({
      name: 'fallback/marker',
      covers: ['text', 'fallback/marker'],
      root: { type: 'sparkline' },
      expect: { text: ['sparkline not shown'] },
    }),
    treeFixture({
      name: 'fallback/unknown-top-level-type',
      covers: ['text', 'fallback/marker'],
      root: { type: 'Not A Plain Word' },
      expect: { text: ['component not shown'], absent: ['Not A Plain Word'] },
    }),
    treeFixture({
      name: 'fallback/known-component-with-an-unknown-prop',
      covers: ['text', 'fallback/alt'],
      root: { type: 'text', content: 'content', glow: true, alt: 'plain stand-in' },
      expect: { text: ['plain stand-in'] },
    }),
    treeFixture({
      name: 'fallback/future-must-honour-container-hides-its-children',
      covers: ['button', 'fallback/children-hidden'],
      root: GATE,
      expect: { text: ['gate not shown'], absent: ['Delete everything'] },
    }),
    treeFixture({
      name: 'fallback/unknown-inside-a-known-container',
      covers: ['stack', 'text', 'button', 'fallback/children-hidden'],
      root: {
        type: 'stack',
        children: [{ type: 'text', content: 'before' }, GATE, { type: 'text', content: 'after' }],
      },
      expect: {
        text: ['before', 'gate not shown', 'after'],
        order: ['before', 'gate not shown', 'after'],
        absent: ['Delete everything'],
      },
    }),
    treeFixture({
      name: 'fallback/confirm-whose-child-is-unknown',
      covers: ['confirm', 'fallback/children-hidden'],
      root: {
        type: 'confirm',
        id: 'sure',
        title: 'Remove it for good?',
        message: 'This cannot be undone.',
        confirmLabel: 'Remove',
        tone: 'danger',
        child: { type: 'future-button', id: 'remove' },
      },
      expect: { text: ['confirm not shown'], absent: ['Remove it for good?', 'Remove'] },
    }),
    treeFixture({
      name: 'fallback/extended-components-degrade',
      covers: ['stack', 'text', 'fallback/extended'],
      root: {
        type: 'stack',
        children: EXTENDED_COMPONENT_TYPES.map((type) => ({
          type,
          id: `x-${type}`,
          alt: `${type} stands in`,
          children: [{ type: 'text', content: 'hidden child' }],
        })),
      },
      expect: {
        text: EXTENDED_COMPONENT_TYPES.map((type) => `${type} stands in`),
        absent: ['hidden child'],
      },
    }),
  ];
}
