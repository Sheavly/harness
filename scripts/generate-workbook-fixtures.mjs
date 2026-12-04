// Writes the files the workbook's attachment checks send (`workbook/attachments/`). Run it to
// regenerate them: `node scripts/generate-workbook-fixtures.mjs`. Every byte comes from this file
// and node:zlib (stored blocks only, so the output never depends on the zlib version), and the
// content is made up here: no third-party file is committed. A test (`scripts/__tests__/`)
// compares the committed files with `buildFixtures()`, so the two cannot drift apart.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';

export const FIXTURES_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'workbook',
  'attachments',
);

const SIZE = 128;
const CENTER = 64;
const RADIUS = 48;

/** A chunk of a PNG: length, type, data and the CRC of type and data. */
function pngChunk(type, data) {
  const head = Buffer.alloc(4);
  const tail = Buffer.alloc(4);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);

  head.writeUInt32BE(data.length);
  tail.writeUInt32BE(crc32(body));

  return Buffer.concat([head, body, tail]);
}

/** The bit rows of a 128x128 image, 1 bit a pixel: 1 inside the circle, 0 outside. */
function circleRows() {
  const rowBytes = SIZE / 8;
  const rows = [];

  for (let y = 0; y < SIZE; y += 1) {
    const row = Buffer.alloc(1 + rowBytes); // the first byte is the filter: none

    for (let x = 0; x < SIZE; x += 1) {
      const inside = (x - CENTER) ** 2 + (y - CENTER) ** 2 <= RADIUS ** 2;

      if (inside) row[1 + (x >> 3)] |= 0x80 >> (x & 7);
    }

    rows.push(row);
  }

  return Buffer.concat(rows);
}

/** A large red circle on white, 128x128, as a 2-colour palette PNG. */
function buildCirclePng() {
  const header = Buffer.alloc(13);

  header.writeUInt32BE(SIZE, 0);
  header.writeUInt32BE(SIZE, 4);
  header.set([1, 3, 0, 0, 0], 8); // 1 bit deep, palette, deflate, adaptive filter, no interlace

  const palette = Buffer.from([255, 255, 255, 220, 20, 20]); // index 0 white, index 1 red

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('PLTE', palette),
    pngChunk('IDAT', deflateSync(circleRows(), { level: 0 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const NOTES = `# Project notes

The internal codename of the migration project is HALCYON-7342.

The project lead is Marit Olsen, and the first milestone is the third of March.
`;

const SALES = `region,units
Fjord,137
Delta,284
Ridge,59
Harbor,412
Meadow,88
`;

/** A one page PDF in Helvetica, with a classic cross-reference table and exact offsets. */
function buildVaultPdf() {
  const text = [
    'BT /F1 14 Tf 18 TL 72 720 Td',
    '(Vault procedures) Tj T*',
    '(The vault access phrase is QUARTZ-LANTERN-4471.) Tj T*',
    '(It is changed on the first day of every quarter.) Tj',
    'ET',
  ].join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${String(text.length)} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = [];

  objects.forEach((body, index) => {
    offsets.push(out.length);
    out += `${String(index + 1)} 0 obj\n${body}\nendobj\n`;
  });

  const xrefAt = out.length;
  const rows = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');

  out += `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n${rows}`;
  out += `trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R >>\nstartxref\n${String(xrefAt)}\n%%EOF\n`;

  return Buffer.from(out, 'latin1');
}

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** A zip of stored (uncompressed) parts, in order, the way an archiver writes one. */
function buildZip(parts) {
  const chunks = [];
  const directory = [];
  let offset = 0;

  for (const [name, text] of parts) {
    const data = Buffer.from(text);
    const label = Buffer.from(name);
    const local = Buffer.alloc(30);
    const central = Buffer.alloc(46);

    // Local header, then the same fields in the central directory entry (which adds the offset).
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(label.length, 26);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(label.length, 28);
    central.writeUInt32LE(offset, 42);
    chunks.push(local, label, data);
    directory.push(central, label);
    offset += local.length + label.length + data.length;
  }

  const directoryBytes = Buffer.concat(directory);
  const end = Buffer.alloc(22);

  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(parts.length, 8);
  end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(directoryBytes.length, 12);
  end.writeUInt32LE(offset, 16);

  return Buffer.concat([...chunks, directoryBytes, end]);
}

/** The XML of a sheet: strings are shared-string indexes, numbers are values. */
function sheetXml(rows, strings) {
  const letters = 'ABCDEFGH';
  const body = rows
    .map((cells, row) => {
      const inner = cells
        .map((cell, column) => {
          const ref = `${letters[column]}${String(row + 1)}`;

          if (typeof cell === 'number') return `<c r="${ref}"><v>${String(cell)}</v></c>`;

          strings.push(cell);

          return `<c r="${ref}" t="s"><v>${String(strings.length - 1)}</v></c>`;
        })
        .join('');

      return `<row r="${String(row + 1)}">${inner}</row>`;
    })
    .join('');

  return `${XML_HEAD}<worksheet xmlns="${MAIN_NS}"><sheetData>${body}</sheetData></worksheet>`;
}

/** A workbook of two sheets: `Summary`, and `Stock` with the quantity the check asks for. */
function buildInventoryXlsx() {
  const strings = [];
  const summary = sheetXml(
    [
      ['Warehouse', 'Total items'],
      ['North', 4021],
    ],
    strings,
  );
  const stock = sheetXml(
    [
      ['Item', 'Quantity'],
      ['Bolts', 120],
      ['Gaskets', 3817],
      ['Washers', 64],
    ],
    strings,
  );
  const shared = strings.map((value) => `<si><t>${value}</t></si>`).join('');
  const sheets = ['Summary', 'Stock']
    .map(
      (name, index) =>
        `<sheet name="${name}" sheetId="${String(index + 1)}" r:id="rId${String(index + 1)}"/>`,
    )
    .join('');
  const relation = (id, type, target) =>
    `<Relationship Id="${id}" Type="${REL_NS}/${type}" Target="${target}"/>`;

  return buildZip([
    [
      '[Content_Types].xml',
      `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>`,
    ],
    [
      'xl/workbook.xml',
      `${XML_HEAD}<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheets>${sheets}</sheets></workbook>`,
    ],
    [
      'xl/_rels/workbook.xml.rels',
      `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relation('rId1', 'worksheet', 'worksheets/sheet1.xml')}${relation('rId2', 'worksheet', 'worksheets/sheet2.xml')}${relation('rId3', 'sharedStrings', 'sharedStrings.xml')}</Relationships>`,
    ],
    [
      'xl/sharedStrings.xml',
      `${XML_HEAD}<sst xmlns="${MAIN_NS}" count="${String(strings.length)}" uniqueCount="${String(strings.length)}">${shared}</sst>`,
    ],
    ['xl/worksheets/sheet1.xml', summary],
    ['xl/worksheets/sheet2.xml', stock],
  ]);
}

/** Every fixture: its file name in `workbook/attachments/`, and its bytes. */
export function buildFixtures() {
  return {
    'red-circle.png': buildCirclePng(),
    'codename.md': Buffer.from(NOTES),
    'sales.csv': Buffer.from(SALES),
    'vault.pdf': buildVaultPdf(),
    'inventory.xlsx': buildInventoryXlsx(),
  };
}

export const WORKSPACES_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'workbook',
  'workspaces',
);

/**
 * Files a fixture workspace holds (`workbook/workspaces/`), by path inside that folder: the
 * `attach-file-image` check imports the picture into the conversation with `attach_file`.
 */
export function buildWorkspaceFixtures() {
  // Named without the colour, so a reply of "red" cannot come from the file name.
  return { 'attach-photo/shape.png': buildCirclePng() };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(FIXTURES_DIR, { recursive: true });

  for (const [name, bytes] of Object.entries(buildFixtures())) {
    writeFileSync(path.join(FIXTURES_DIR, name), bytes);
    console.log(`${name}: ${String(bytes.length)} bytes`);
  }

  for (const [name, bytes] of Object.entries(buildWorkspaceFixtures())) {
    mkdirSync(path.dirname(path.join(WORKSPACES_DIR, name)), { recursive: true });
    writeFileSync(path.join(WORKSPACES_DIR, name), bytes);
    console.log(`workspaces/${name}: ${String(bytes.length)} bytes`);
  }
}
