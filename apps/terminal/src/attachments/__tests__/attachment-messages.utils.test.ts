import { describe, expect, it } from 'vitest';
import {
  detachedLine,
  notSeenNotice,
  refusedLine,
  stagedLine,
  stagedList,
  unknownExtensionReason,
  unseenImagesWarning,
} from '../attachment-messages.utils.js';
import type { StagedFile } from '../attachments.types.js';

// An escape, a C1 control (CSI), a right-to-left override and a newline in one name.
const HOSTILE = 'a\u001b[31m\u009b2J\u202egpj.exe\nforged line.png';
const SHOWN = String.raw`a\u001b[31m\u009b2J\u202egpj.exe\nforged line.png`;
const FILE: StagedFile = {
  input: { mediaType: 'image/png', data: 'AA==', name: HOSTILE },
  label: { mediaType: 'image/png', name: HOSTILE, bytes: 1 },
};

/** Whether `text` holds a character that could steer a terminal or end a line early. */
function steers(text: string): boolean {
  return /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text.replaceAll('\n', ''));
}

describe('every printed name goes through one sanitiser', () => {
  it('escapes a hostile name in the staged line, the list and the detach lines', () => {
    const lines = [
      stagedLine(FILE),
      stagedList([FILE]),
      detachedLine({ removed: [HOSTILE], asked: undefined }),
      detachedLine({ removed: [], asked: HOSTILE }),
    ];

    for (const line of lines) {
      expect(steers(line)).toBe(false);
      expect(line.split('\n').length).toBeLessThanOrEqual(1);
      expect(line).toContain(SHOWN);
    }
  });

  it('escapes the names and the model of both warnings', () => {
    const local = unseenImagesWarning({ model: HOSTILE, names: [HOSTILE, 'b.png'] });
    const server = notSeenNotice([HOSTILE, 'b.png']);

    for (const line of [local, server]) {
      expect(steers(line)).toBe(false);
      expect(line.split('\n')).toHaveLength(1);
      expect(line).toContain(SHOWN);
    }
  });

  it('escapes a path typed and an extension in a refusal', () => {
    expect(steers(refusedLine({ path: HOSTILE, reason: 'no such file' }))).toBe(false);
    expect(refusedLine({ path: HOSTILE, reason: 'x' }).split('\n')).toHaveLength(1);
    expect(steers(unknownExtensionReason('.a\u009bb'))).toBe(false);
  });
});
