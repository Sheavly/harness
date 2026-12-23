import type {
  Fixture,
  FixtureExpectation,
  LiveFixtureSource,
} from '../conformance/conformance.types.js';
import { mediaComponent } from './conformance-media.fake.js';
import { entryEvent, putEntry } from './view-entries.fake.js';

/** The signature of a PNG: the first bytes of a frame the fixtures' streams give. */
const PNG_START = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

type LiveFixtureParams = {
  name: string;
  covers: string[];
  owner?: string;
  root: Record<string, unknown>;
  sources: LiveFixtureSource[];
  expect: FixtureExpectation;
};

/** A fixture whose one view binds a log to a node, with what the node gives. */
function liveFixture(params: LiveFixtureParams): Fixture {
  const { name, covers, owner = 'build', root, sources, expect } = params;

  return {
    name,
    covers,
    input: { kind: 'live', events: [entryEvent(putEntry({ owner, root }))], sources },
    expect,
  };
}

function outputLog(extra: Record<string, unknown> = {}) {
  return {
    type: 'log',
    title: 'Build output',
    source: { kind: 'node-output', node: 'c1' },
    ...extra,
  };
}

function outputOf(text: string[], finish?: 'fail'): LiveFixtureSource {
  return {
    kind: 'node-output',
    node: 'c1',
    chunks: text.map((chunk) => ({ text: chunk })),
    ...(finish && { finish }),
  };
}

/**
 * The live-source fixtures: a `log` bound to a node shows the lines the node gave, in a UI that
 * follows its sources (`runLiveConformance`). One for each kind of source the wire has, and the
 * rules that matter for output nobody trusted: a character cut between two chunks is whole, an
 * escape sequence never shows, only the last `tail` lines show, a node that failed still shows
 * what it gave, and an extension view shows only its own entries. They are not in
 * `conformanceFixtures()` yet: a UI opts in by running them.
 */
export function liveFixtures(): Fixture[] {
  return [
    liveFixture({
      name: 'source/node-output',
      covers: ['log', 'source/node-output'],
      root: outputLog(),
      sources: [outputOf(['compiling\n', 'tests pas', 'sed\n'])],
      expect: {
        text: ['Build output', 'compiling', 'tests passed'],
        order: ['Build output', 'compiling', 'tests passed'],
        absent: ['(live log: c1)'],
      },
    }),
    liveFixture({
      name: 'source/node-output-multibyte-split-across-chunks',
      covers: ['source/node-output'],
      root: outputLog(),
      sources: [
        {
          kind: 'node-output',
          node: 'c1',
          chunks: [{ text: 'cost: ' }, { bytes: [0xe2, 0x82] }, { bytes: [0xac, 0x0a] }],
        },
      ],
      expect: { text: ['cost: €'], absent: ['\uFFFD'] },
    }),
    liveFixture({
      name: 'source/node-output-escape-sequences',
      covers: ['source/node-output', 'injection/escape-sequences-in-log-lines'],
      root: outputLog({ ansi: 'sgr' }),
      sources: [
        outputOf([
          '\u001b[31mred\u001b[0m text\n',
          '\u001b]0;pwned\u0007safe\n',
          'move\u001b[2Jd\u202E away\n',
        ]),
      ],
      expect: {
        text: ['red text', 'safe', 'moved away'],
        absent: ['\u001b', '\u0007', '\u202E', 'pwned'],
      },
    }),
    liveFixture({
      name: 'source/node-output-shows-the-tail',
      covers: ['source/node-output'],
      root: outputLog({ tail: 2 }),
      sources: [outputOf(['line 1\nline 2\nline 3\nline 4\n'])],
      expect: { text: ['line 3', 'line 4'], absent: ['line 1', 'line 2'] },
    }),
    liveFixture({
      name: 'source/node-output-failed-keeps-what-it-gave',
      covers: ['source/node-output'],
      root: outputLog(),
      sources: [outputOf(['partial output\n'], 'fail')],
      expect: { text: ['partial output'] },
    }),
    liveFixture({
      name: 'source/frames',
      covers: ['media', 'source/frames'],
      owner: 'browser',
      root: mediaComponent(),
      sources: [
        {
          kind: 'frames',
          stream: 'browser.page',
          frames: [
            { seq: 0, mediaType: 'image/png', width: 2, height: 2, bytes: PNG_START },
            { seq: 1, mediaType: 'image/png', width: 2, height: 2, bytes: PNG_START },
          ],
        },
      ],
      // A UI that does not announce media draws what it degrades to, whatever the stream gives.
      expect: {
        text: ['Live view of Example', 'live view not available here'],
        absent: ['browser.page', 'image/png', '137'],
      },
    }),
    liveFixture({
      name: 'source/node-entries',
      covers: ['log', 'source/node-entries'],
      owner: 'notes',
      root: {
        type: 'log',
        title: 'Notes',
        source: { kind: 'node-entries', node: 'x1' },
      },
      sources: [
        {
          kind: 'node-entries',
          node: 'x1',
          entries: [
            { type: 'notes.added', text: 'first note' },
            { type: 'other.added', text: 'a note of another extension' },
            { type: 'notes.added', text: 'second note' },
          ],
        },
      ],
      expect: {
        text: ['Notes', 'first note', 'second note'],
        order: ['first note', 'second note'],
        absent: ['a note of another extension'],
      },
    }),
  ];
}
