import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildTestXlsx } from '../../testing/xlsx-builder.fake.js';
import { buildTestZip, withEndRecord } from '../../testing/zip-writer.fake.js';
import type { TestZipEntry } from '../../testing/xlsx-builder.types.js';
import { readZipDirectory } from '../zip-directory.utils.js';

const MIB = 1_048_576;

function problemOf(file: Buffer): string {
  const read = readZipDirectory(file);

  return read.ok ? 'none' : read.problem;
}

const small: TestZipEntry = { name: 'a.xml', data: '<a/>' };

/** The nth central entry's offset in a zip built by the test writer. */
function centralEntryAt(params: { file: Buffer; index: number }): number {
  const { file, index } = params;
  const signature = Buffer.from([0x50, 0x4b, 0x01, 0x02]);
  let at = file.indexOf(signature);

  for (let seen = 0; seen < index; seen += 1) at = file.indexOf(signature, at + 4);

  return at;
}

describe('the zip directory of a workbook', () => {
  it('lists the parts of a real workbook with where their data is, without inflating anything', () => {
    const read = readZipDirectory(buildTestXlsx({ sheets: [{ name: 'a', rows: [['x']] }] }));

    expect(read.ok).toBe(true);

    const names = read.ok ? read.directory.entries.map((entry) => entry.name) : [];

    expect(names).toEqual(
      expect.arrayContaining([
        '[Content_Types].xml',
        'xl/workbook.xml',
        'xl/worksheets/sheet1.xml',
      ]),
    );
  });

  it('finds the end record under a comment, and is not fooled by a fake one inside the comment', () => {
    const fake = Buffer.concat([Buffer.from([0x50, 0x4b, 0x05, 0x06]), Buffer.alloc(30, 1)]);
    const file = buildTestZip([small], `${fake.toString('latin1')} tail`);

    expect(problemOf(file)).toBe('none');
  });
});

describe('a file that is not a zip, or is a broken one', () => {
  it.each([
    ['text', Buffer.from('hello there, not a zip at all')],
    ['an empty file', Buffer.alloc(0)],
    ['an empty zip (a bare end record)', buildTestZip([])],
    ['a legacy .xls (an OLE2 header)', Buffer.from('d0cf11e0a1b11ae1', 'hex')],
  ])('is not a zip: %s', (_name, file) => {
    expect(problemOf(file)).toBe('not_zip');
  });

  it('is damaged when it is cut short, with no end record', () => {
    const file = buildTestZip([small]);

    expect(problemOf(file.subarray(0, file.length - 40))).toBe('damaged');
  });

  it.each([
    ['an end record that claims more entries than the directory holds', { entries: 3 }],
    ['a directory that starts past the end of the file', { entries: 1, offset: 10_000_000 }],
    ['a directory larger than the file', { entries: 1, size: 5_000_000 }],
  ])('is damaged for %s', (_name, claim) => {
    expect(problemOf(withEndRecord({ file: buildTestZip([small]), ...claim }))).toBe('damaged');
  });

  it('is damaged when a stored part says two sizes', () => {
    expect(
      problemOf(
        buildTestZip([{ name: 'a', data: 'abcd', method: 'stored', declaredCompressed: 2 }]),
      ),
    ).toBe('damaged');
  });
});

describe('a zip with what nothing here can bound', () => {
  it('refuses an encrypted part, whether the flag says weak or strong encryption', () => {
    expect(problemOf(buildTestZip([{ ...small, flags: 0x1 }]))).toBe('encrypted');
    expect(problemOf(buildTestZip([{ ...small, flags: 0x40 }]))).toBe('encrypted');
  });

  it.each([
    ['a zip64 entry count', { entries: 0xffff }],
    ['a zip64 directory size', { entries: 1, size: 0xffffffff }],
    ['a zip64 directory offset', { entries: 1, offset: 0xffffffff }],
    ['several disks', { entries: 1, disk: 1 }],
  ])('refuses %s as unsupported', (_name, claim) => {
    expect(problemOf(withEndRecord({ file: buildTestZip([small]), ...claim }))).toBe('unsupported');
  });

  it('refuses a compression method that is neither stored nor deflate', () => {
    const file = buildTestZip([small]);

    file.writeUInt16LE(9, centralEntryAt({ file, index: 0 }) + 10);

    expect(problemOf(file)).toBe('unsupported');
  });

  it('refuses a part that declares a zip64 size', () => {
    expect(problemOf(buildTestZip([{ ...small, declaredUncompressed: 0xffffffff }]))).toBe(
      'unsupported',
    );
  });
});

describe('a zip that declares more than a workbook has', () => {
  it('refuses a million entries, however the end record counts them', () => {
    const file = buildTestZip([small]);

    expect(problemOf(withEndRecord({ file, entries: 5000 }))).toBe('unsafe');
    // 65,535 and more are zip64's: unsupported, never read.
    expect(problemOf(withEndRecord({ file, entries: 0xffff }))).toBe('unsupported');
  });

  it('refuses more real entries than the bound, before reading any of them', () => {
    const many = Array.from({ length: 1001 }, (_unused, index) => ({
      name: `p${String(index)}.xml`,
      data: '<a/>',
    }));

    expect(problemOf(buildTestZip(many))).toBe('unsafe');
  });

  it('refuses a part that declares more than one part may inflate to, even at a modest ratio', () => {
    const entry = {
      name: 'big.xml',
      data: '<a/>',
      packed: randomBytes(MIB),
      declaredUncompressed: 70 * MIB,
    };

    expect(problemOf(buildTestZip([entry]))).toBe('unsafe');
  });

  it('refuses parts that together declare more than a workbook may inflate to', () => {
    const parts = Array.from({ length: 5 }, (_unused, index) => ({
      name: `p${String(index)}.xml`,
      data: '<a/>',
      packed: randomBytes(MIB),
      declaredUncompressed: 60 * MIB,
    }));

    expect(problemOf(buildTestZip(parts))).toBe('unsafe');
  });

  it('refuses a ratio no honest part has: a megabyte-sized claim from a few kilobytes', () => {
    const entry = {
      name: 'x.xml',
      data: '<a/>',
      packed: randomBytes(10_000),
      declaredUncompressed: 10 * MIB,
    };

    expect(problemOf(buildTestZip([entry]))).toBe('unsafe');
  });

  it('does not apply the ratio to a small part: a few kilobytes of repeats are normal', () => {
    const entry = {
      name: 'x.xml',
      data: '<a/>',
      packed: randomBytes(100),
      declaredUncompressed: 100_000,
    };

    expect(problemOf(buildTestZip([entry]))).toBe('none');
  });

  it('refuses a part whose data reaches into the directory', () => {
    expect(problemOf(buildTestZip([{ ...small, declaredCompressed: 5000 }]))).toBe('unsafe');
  });

  it('refuses parts that overlap: one part inside the stored data of another', () => {
    const inner = buildTestZip([{ name: 'b.xml', data: '<b/>' }]);
    const innerEnd = inner.readUInt32LE(
      inner.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])) + 16,
    );
    const outer = buildTestZip([
      { name: 'a.xml', data: inner.subarray(0, innerEnd), method: 'stored' },
      { name: 'b.xml', data: '<b/>' },
    ]);
    // The second entry now points at the header that sits inside the first one's data.
    const secondEntry = centralEntryAt({ file: outer, index: 1 });

    outer.writeUInt32LE(30 + 'a.xml'.length, secondEntry + 42);

    expect(problemOf(outer)).toBe('unsafe');
  });
});

describe('a zip with names that are not plain paths inside the file', () => {
  it.each([
    ['a parent folder', '../evil.xml'],
    ['a parent folder in the middle', 'xl/../../evil.xml'],
    ['an absolute path', '/etc/passwd'],
    ['a backslash', 'xl\\workbook.xml'],
    ['a drive', 'C:/windows/x.xml'],
    ['a control character', 'x\u0001y.xml'],
    ['a name past the bound', `${'a'.repeat(600)}.xml`],
  ])('refuses %s', (_name, name) => {
    expect(problemOf(buildTestZip([{ name, data: '<a/>' }]))).toBe('bad_name');
  });

  it('refuses two parts with one name: two readers would see two files', () => {
    expect(problemOf(buildTestZip([small, small]))).toBe('bad_name');
  });

  it('refuses a local header that names another file than the directory does', () => {
    expect(problemOf(buildTestZip([{ ...small, localName: 'b.xml' }]))).toBe('bad_name');
  });
});
