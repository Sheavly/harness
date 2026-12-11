import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { snapshotOf } from '../../testing/channel-migration.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { DETECTION_RULES } from '../format-chain.constants.js';
import { detectFormat } from '../format-detect.utils.js';
import { readFormatEvidence } from '../format-evidence.helper.js';
import type { DetectionRule, FormatEvidence } from '../format-upgrade.types.js';

const temp = useTempFolder('format-detect-');

const evidenceOf = (...names: string[]): FormatEvidence => ({ names: new Set(names) });
const has = (name: string) => (evidence: FormatEvidence) => evidence.names.has(name);

describe('the detector of an unversioned conversation', () => {
  it('has five rules: a stream and no channel is version 0, a stream and channels with no tree is version 1, a tree is version 2, any other with an index is version 3, one with no index and a history is version 4, a folder with neither is the latest', () => {
    expect(DETECTION_RULES.map(({ version }) => version)).toEqual([0, 1, 2, 3, 4]);

    const cases: [string, FormatEvidence, number][] = [
      [
        'a new empty conversation: the index is the one thing the last step reads',
        evidenceOf('index.json'),
        3,
      ],
      ['nothing at all: no history for the last step to read', evidenceOf(), 5],
      ['channels and no index', evidenceOf('channels', 'channels/main.jsonl'), 5],
      ['a history and no index', evidenceOf('history.jsonl'), 4],
      ['sub-agent histories and no index', evidenceOf('agents'), 4],
      ['the oldest history alone', evidenceOf('index.json', 'history.json'), 3],
      ['a stream only', evidenceOf('index.json', 'stream.jsonl'), 0],
      ['a stream and an empty channels folder', evidenceOf('stream.jsonl', 'channels'), 0],
      ['a stream and the oldest history', evidenceOf('stream.jsonl', 'history.json'), 0],
      ['a stream and its history', evidenceOf('stream.jsonl', 'history.jsonl', 'index.json'), 0],
      [
        'a stream with its channels and its tree (a migrated one)',
        evidenceOf('stream.jsonl', 'channels', 'channels/tree.jsonl', 'channels/a1.jsonl'),
        2,
      ],
      [
        'a tree and agent channels, the first entry of which the detector does not read',
        evidenceOf('index.json', 'channels', 'channels/tree.jsonl', 'channels/a1.jsonl'),
        2,
      ],
      [
        'a stream and channels with no tree',
        evidenceOf('index.json', 'stream.jsonl', 'channels', 'channels/a1.jsonl'),
        1,
      ],
      [
        'the half form: channels with no tree and no stream, which no step can repair',
        evidenceOf('index.json', 'channels', 'channels/main.jsonl'),
        3,
      ],
      ['a tree and no stream', evidenceOf('index.json', 'channels', 'channels/tree.jsonl'), 2],
      [
        'a stream and a stray file in channels (no log)',
        evidenceOf('stream.jsonl', 'channels', 'channels/tree.full'),
        0,
      ],
    ];

    for (const [label, evidence, version] of cases) {
      expect(detectFormat({ evidence, latest: 5 }), label).toBe(version);
    }
  });

  it('answers the form of the first rule that matches, and the latest when none does', () => {
    const rules: DetectionRule[] = [
      { version: 0, matches: has('history.json') },
      { version: 1, matches: has('stream.jsonl') },
      { version: 2, matches: has('channels') },
    ];

    expect(detectFormat({ evidence: evidenceOf('history.json'), latest: 3, rules })).toBe(0);
    expect(detectFormat({ evidence: evidenceOf('stream.jsonl'), latest: 3, rules })).toBe(1);
    expect(detectFormat({ evidence: evidenceOf('channels'), latest: 3, rules })).toBe(2);
    expect(detectFormat({ evidence: evidenceOf('index.json'), latest: 3, rules })).toBe(3);
  });

  it('infers the lower version when the evidence is ambiguous, so its steps are run again', () => {
    const rules: DetectionRule[] = [
      { version: 1, matches: has('stream.jsonl') },
      { version: 2, matches: has('channels') },
    ];

    expect(
      detectFormat({ evidence: evidenceOf('stream.jsonl', 'channels'), latest: 3, rules }),
    ).toBe(1);
  });
});

describe('the evidence of a conversation folder', () => {
  it('names what the folder holds and the files of its channels folder, and writes nothing', async () => {
    const folder = path.join(temp.path(), 'conversation');

    await mkdir(path.join(folder, 'channels'), { recursive: true });
    await writeFile(path.join(folder, 'index.json'), '{}');
    await writeFile(path.join(folder, 'channels', 'tree.jsonl'), '');

    const before = await snapshotOf(temp.path());
    const { names } = await readFormatEvidence({ folder });

    expect([...names].toSorted()).toEqual(['channels', 'channels/tree.jsonl', 'index.json']);
    expect(await snapshotOf(temp.path())).toEqual(before);
  });

  it('is empty for a folder that is not there', async () => {
    const { names } = await readFormatEvidence({ folder: path.join(temp.path(), 'nowhere') });

    expect(names.size).toBe(0);
  });
});
