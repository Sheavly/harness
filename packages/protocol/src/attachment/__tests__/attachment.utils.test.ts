import { describe, expect, it } from 'vitest';
import {
  attachmentPlaceholder,
  describeAttachment,
  describeAttachments,
  formatBytes,
} from '../attachment.utils.js';

describe('formatBytes', () => {
  it('reads at a glance', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(2 * 1024 * 1024)).toBe('2 MB');
    expect(formatBytes(3 * 1024 ** 3)).toBe('3 GB');
  });
});

describe('describeAttachment', () => {
  it('names the file, its type and its size for a person, an image included', () => {
    expect(
      describeAttachment({
        mediaType: 'image/png',
        name: 'photo.png',
        bytes: 1536,
        facts: { width: 1, height: 1 },
      }),
    ).toBe('photo.png (image/png, 1.5 KB)');
  });

  it('says a file with no name is unnamed, and lists several in order', () => {
    expect(describeAttachment({ mediaType: 'text/csv', bytes: 10 })).toBe(
      'unnamed (text/csv, 10 B)',
    );
    expect(
      describeAttachments([
        { mediaType: 'text/csv', name: 'a.csv', bytes: 1 },
        { mediaType: 'image/gif', bytes: 2 },
      ]),
    ).toBe('a.csv (text/csv, 1 B), unnamed (image/gif, 2 B)');
    expect(describeAttachments([])).toBe('');
  });
});

describe('attachmentPlaceholder', () => {
  it('names an image by its size and format when its type kept them', () => {
    const image = { mediaType: 'image/png', bytes: 100, facts: { width: 1280, height: 800 } };

    expect(attachmentPlaceholder(image)).toBe('[image: 1280x800 png]');
  });

  it('names any other file by its name, type and size', () => {
    expect(
      attachmentPlaceholder({ mediaType: 'application/pdf', name: 'report.pdf', bytes: 90_000 }),
    ).toBe('[attachment: report.pdf, application/pdf, 87.9 KB]');
  });

  it('says so for a file with no name, and for an image whose size is not known', () => {
    expect(attachmentPlaceholder({ mediaType: 'text/csv', bytes: 10 })).toBe(
      '[attachment: unnamed, text/csv, 10 B]',
    );
    expect(attachmentPlaceholder({ mediaType: 'image/webp', bytes: 2048 })).toBe(
      '[attachment: unnamed, image/webp, 2 KB]',
    );
  });
});
