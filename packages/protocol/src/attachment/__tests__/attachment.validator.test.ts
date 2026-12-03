import { describe, expect, it } from 'vitest';
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_FACTS,
  MAX_INLINE_ATTACHMENT_BASE64_CHARS,
} from '../attachment.constants.js';
import {
  attachmentFactsSchema,
  attachmentInputSchema,
  attachmentNameSchema,
  attachmentRefSchema,
  inlineAttachmentSchema,
  mediaTypeSchema,
  storedAttachmentSchema,
} from '../attachment.validator.js';

const ref = () => crypto.randomUUID();
const stored = {
  attachment: ref(),
  mediaType: 'application/pdf',
  name: 'report.pdf',
  bytes: 1024,
  facts: { pages: 12 },
};

describe('the limits', () => {
  it('let an inline attachment hold exactly the bytes a stored one may', () => {
    expect(MAX_INLINE_ATTACHMENT_BASE64_CHARS).toBe(Math.ceil(MAX_ATTACHMENT_BYTES / 3) * 4);
  });
});

describe('an attachment reference', () => {
  it('is a lowercase uuid, never a path', () => {
    expect(attachmentRefSchema.safeParse(ref()).success).toBe(true);
    expect(attachmentRefSchema.safeParse('../../etc/passwd').success).toBe(false);
    expect(attachmentRefSchema.safeParse(ref().toUpperCase()).success).toBe(false);
  });
});

describe('a media type', () => {
  it('is lowercase type/subtype with no parameters', () => {
    const good = [
      'image/png',
      'application/pdf',
      'text/csv',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.api+json',
    ];
    const bad = ['', 'png', 'image/', '/png', 'Image/PNG', 'text/plain; charset=utf-8', 'a b/c'];

    for (const type of good) expect(mediaTypeSchema.safeParse(type).success).toBe(true);
    for (const type of bad) expect(mediaTypeSchema.safeParse(type).success).toBe(false);
  });
});

describe('a file name', () => {
  it('is one name, never a path, and has no control characters', () => {
    for (const name of ['report.pdf', 'Q3 budget (final).xlsx', 'données.csv']) {
      expect(attachmentNameSchema.safeParse(name).success).toBe(true);
    }

    const bad = [
      '',
      '.',
      '..',
      '../secret',
      'a/b.txt',
      'a\\b.txt',
      'line\nbreak.txt',
      'nul\u0000.txt',
    ];

    for (const name of bad) expect(attachmentNameSchema.safeParse(name).success).toBe(false);
  });

  it('holds nothing a person cannot see or that can spoof its extension', () => {
    const spoofing = [
      'photo\u202Egpj.exe',
      'a\u200Bb.txt',
      'a\u2028b.txt',
      'c1\u0085.txt',
      '\uFEFFname.txt',
      'soft\u00ADhyphen.txt',
      'arabic\u061Cmark.txt',
      '\u2800\u3164.txt',
      'variation\uFE01.txt',
      `selector${String.fromCodePoint(0xe0100)}.txt`,
      `tag${String.fromCodePoint(0xe0041)}.txt`,
    ];

    for (const name of spoofing) expect(attachmentNameSchema.safeParse(name).success).toBe(false);

    for (const name of ['   ', '\t ', 'a\u034Fb', `m${String.fromCodePoint(0x1d173)}.txt`]) {
      expect(attachmentNameSchema.safeParse(name).success).toBe(false);
    }

    // The joiner makes emoji sequences, so a name with one is a name.
    expect(attachmentNameSchema.safeParse('family\u{1F468}\u200D\u{1F469}.txt').success).toBe(true);
    expect(attachmentNameSchema.safeParse('日本語のファイル.txt').success).toBe(true);
  });
});

describe('the facts kept about an attachment', () => {
  it('are a few short texts and numbers', () => {
    expect(
      attachmentFactsSchema.safeParse({ width: 640, height: 480, space: 'sRGB' }).success,
    ).toBe(true);
    expect(attachmentFactsSchema.safeParse({ nested: { a: 1 } }).success).toBe(false);
    expect(attachmentFactsSchema.safeParse({ note: 'x'.repeat(201) }).success).toBe(false);
  });

  it('are refused past the count a message can afford', () => {
    const many = Object.fromEntries(
      Array.from({ length: MAX_ATTACHMENT_FACTS + 1 }, (_, index) => [`fact${index}`, index]),
    );

    expect(attachmentFactsSchema.safeParse(many).success).toBe(false);
  });
});

describe('a stored attachment', () => {
  it('holds a reference, what is known about the bytes, and optionally a name and facts', () => {
    expect(storedAttachmentSchema.parse(stored)).toEqual(stored);
    expect(
      storedAttachmentSchema.safeParse({
        attachment: ref(),
        mediaType: 'text/csv',
        bytes: 10,
      }).success,
    ).toBe(true);
  });

  it('refuses an empty or oversized file, a bad type, and a reference that is not a uuid', () => {
    const bad = [
      { ...stored, bytes: 0 },
      { ...stored, bytes: MAX_ATTACHMENT_BYTES + 1 },
      { ...stored, mediaType: 'PDF' },
      { ...stored, attachment: '/tmp/file' },
    ];

    for (const attachment of bad) {
      expect(storedAttachmentSchema.safeParse(attachment).success).toBe(false);
    }
  });
});

describe('an inline attachment', () => {
  it('holds a media type, base64 data and optionally a name', () => {
    expect(
      inlineAttachmentSchema.safeParse({ mediaType: 'text/csv', name: 'a.csv', data: 'YSxi' })
        .success,
    ).toBe(true);
  });

  it('refuses data that is not base64, empty data and data past the limit', () => {
    const bad = [
      { mediaType: 'text/csv', data: 'not base64!' },
      { mediaType: 'text/csv', data: '' },
      { mediaType: 'text/csv', data: 'A'.repeat(MAX_INLINE_ATTACHMENT_BASE64_CHARS + 4) },
    ];

    for (const attachment of bad) {
      expect(inlineAttachmentSchema.safeParse(attachment).success).toBe(false);
    }
  });
});

describe('an attachment a caller hands over', () => {
  it('is its bytes or the reference of one it uploaded, not both and not neither', () => {
    const inline = { mediaType: 'image/png', data: 'aGk=' };
    const attached = { attachment: ref() };

    expect(attachmentInputSchema.safeParse(inline).success).toBe(true);
    expect(attachmentInputSchema.safeParse(attached).success).toBe(true);
    expect(attachmentInputSchema.safeParse({ ...inline, ...attached }).success).toBe(false);
    expect(attachmentInputSchema.safeParse({}).success).toBe(false);
  });
});
