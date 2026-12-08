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
  it('has no rule yet, so every form that is stored today is version 0', () => {
    expect(DETECTION_RULES).toEqual([]);

    for (const evidence of [
      evidenceOf(),
      evidenceOf('history.json'),
      evidenceOf('stream.jsonl', 'index.json'),
      evidenceOf('index.json', 'channels', 'channels/main.jsonl'),
      evidenceOf('index.json', 'channels', 'channels/tree.jsonl'),
    ]) {
      expect(detectFormat({ evidence, latest: 0 })).toBe(0);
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
