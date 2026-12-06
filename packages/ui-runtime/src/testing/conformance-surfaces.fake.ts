import type { Fixture } from '../conformance/conformance.types.js';
import type { OptionalSurface } from '../catalogue/catalogue.types.js';
import { feedFixture } from './conformance-build.fake.js';
import { coreSamples } from './core-samples.fake.js';
import { entryEvent, putEntry } from './view-entries.fake.js';

const STATUS_ROOT = {
  type: 'stack',
  children: [
    { type: 'progress', value: 0.5, label: 'Deploy', state: 'running' },
    { type: 'text', content: 'tests passing' },
  ],
};
const PANEL_ROOT = { type: 'text', content: 'panel body' };
const TOAST_ROOT = { type: 'text', content: 'Saved the file' };

function onSurface(params: {
  name: string;
  surface: 'status' | 'panel' | 'notification';
  draws: OptionalSurface[];
  root: unknown;
  text: string[];
  covers: string[];
}): Fixture {
  const { name, surface, draws, root, text, covers } = params;
  const header =
    surface === 'status'
      ? {}
      : { title: 'Heading', ...(surface === 'notification' && { ttl: 5_000 }) };

  return feedFixture({
    name,
    covers: [...covers, `surface/${surface}`],
    surfaces: draws,
    events: [entryEvent(putEntry({ root, surface, extra: header }))],
    expect: { text, ...(text.length > 1 && { order: text }) },
  });
}

/**
 * Every surface, drawn by a UI that has it and degraded for one that does not (spec §8.1): the
 * views of a surface a UI lacks reach it on a surface it draws, so what they say is still there.
 */
export function surfaceFixtures(): Fixture[] {
  const statusText = ['Deploy', 'tests passing'];
  const statusCovers = ['stack', 'progress', 'text'];

  return [
    onSurface({
      name: 'surface/status-drawn',
      surface: 'status',
      draws: ['status'],
      root: STATUS_ROOT,
      text: statusText,
      covers: statusCovers,
    }),
    onSurface({
      name: 'surface/status-without-a-status-surface',
      surface: 'status',
      draws: [],
      root: STATUS_ROOT,
      text: statusText,
      covers: statusCovers,
    }),
    onSurface({
      name: 'surface/status-too-big-for-a-line',
      surface: 'status',
      draws: ['status'],
      root: coreSamples().table,
      text: ['Name', 'readme.md'],
      covers: ['table'],
    }),
    onSurface({
      name: 'surface/panel-drawn',
      surface: 'panel',
      draws: ['panel'],
      root: PANEL_ROOT,
      text: ['panel body'],
      covers: ['text'],
    }),
    onSurface({
      name: 'surface/panel-without-a-panel-surface',
      surface: 'panel',
      draws: [],
      root: PANEL_ROOT,
      text: ['panel body'],
      covers: ['text'],
    }),
    onSurface({
      name: 'surface/notification-drawn',
      surface: 'notification',
      draws: ['notification'],
      root: TOAST_ROOT,
      text: ['Saved the file'],
      covers: ['text'],
    }),
    onSurface({
      name: 'surface/notification-flashed-on-the-status-line',
      surface: 'notification',
      draws: ['status'],
      root: TOAST_ROOT,
      text: ['Saved the file'],
      covers: ['text'],
    }),
    onSurface({
      name: 'surface/notification-without-a-surface',
      surface: 'notification',
      draws: [],
      root: TOAST_ROOT,
      text: ['Saved the file'],
      covers: ['text'],
    }),
  ];
}
