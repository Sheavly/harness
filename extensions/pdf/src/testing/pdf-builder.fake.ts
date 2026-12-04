/** What a test PDF holds: the text of each page, and the hostile extras a test adds. */
type TestPdfSpec = {
  /** One entry per page; a `\n` starts a new line. Bytes 1 to 3 may be mapped by `toUnicode`. */
  pages: readonly string[];
  /** Bytes (1 to 255) of the page text and the characters the font says they are. */
  toUnicode?: Readonly<Record<number, string>>;
  /** Extra text for the catalog dictionary, e.g. `/OpenAction 9 0 R`. */
  catalogExtra?: string;
  /** Extra text for every page dictionary, e.g. `/Annots [100 0 R]`. */
  pageExtra?: string;
  /** Extra indirect objects (`9 0 obj … endobj`), written after the page tree. */
  extraObjects?: readonly string[];
  /** Extra text for the trailer dictionary, e.g. `/Encrypt 10 0 R`. */
  trailerExtra?: string;
  /** The `/Count` the page tree claims, when it lies about how many pages there are. */
  claimedCount?: number;
  /** End with a cross-reference stream object (a placeholder, not readable by a parser) instead of a table and trailer. */
  xrefStream?: boolean;
  /** Written after `%%EOF`. */
  trailingBytes?: string;
};

const FIRST_EXTRA_OBJECT = 100;

function escapeLiteral(text: string): string {
  return text.replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)');
}

/** A character as it is written in a string: bytes below the space as octal escapes. */
function octalBelowSpace(char: string): string {
  const code = char.charCodeAt(0);

  return code < 32 ? `\\${code.toString(8).padStart(3, '0')}` : char;
}

/** Text shown with `Tj` and `T*`: one line per `\n`; bytes below 32 are written as octal escapes. */
function contentOf(text: string): string {
  const lines = text
    .split('\n')
    .map((line) => {
      const escaped = Array.from(escapeLiteral(line), octalBelowSpace).join('');

      return `(${escaped}) Tj`;
    })
    .join('\nT*\n');

  return `BT /F1 12 Tf 14 TL 72 720 Td\n${lines}\nET`;
}

function toUnicodeCMap(map: Readonly<Record<number, string>>): string {
  const hex = (text: string) =>
    Array.from(text)
      .flatMap((char) => {
        const code = char.codePointAt(0) ?? 0;

        if (code < 0x1_0000) return [code];

        const offset = code - 0x1_0000;

        return [0xd800 + (offset >> 10), 0xdc00 + (offset & 0x3ff)];
      })
      .map((unit) => unit.toString(16).padStart(4, '0'))
      .join('');
  const entries = Object.entries(map).map(
    ([code, text]) => `<${Number(code).toString(16).padStart(2, '0')}> <${hex(text)}>`,
  );

  return [
    '/CIDInit /ProcSet findresource begin 12 dict begin begincmap',
    '/CMapName /Test def /CMapType 2 def',
    '1 begincodespacerange <00> <FF> endcodespacerange',
    `${String(entries.length)} beginbfchar`,
    ...entries,
    'endbfchar endcmap CMapName currentdict /CMap defineresource pop end end',
  ].join('\n');
}

function stream(body: string): string {
  return `<< /Length ${String(body.length)} >>\nstream\n${body}\nendstream`;
}

/**
 * A small valid PDF written by hand: a catalog, a page tree, one page object and one text object
 * per entry of `pages` (Helvetica) and a classic cross-reference table with exact offsets. Object
 * 1 is the catalog, 2 the page tree, 3 the font, 4 its character map, the pages start at 6 and
 * their text objects follow them; extras start at 100. Enough for the text extraction tests to
 * read known text, and to carry the hostile objects (actions, an encryption entry).
 */
export function buildTestPdf(spec: TestPdfSpec): Buffer {
  const { pages, toUnicode, catalogExtra = '', extraObjects = [], trailerExtra = '' } = spec;
  const pageObjectBase = 6;
  const kids = pages.map((_page, index) => `${String(pageObjectBase + index)} 0 R`).join(' ');
  const objects = new Map<number, string>();

  objects.set(1, `<< /Type /Catalog /Pages 2 0 R ${catalogExtra} >>`);
  objects.set(
    2,
    `<< /Type /Pages /Kids [${kids}] /Count ${String(spec.claimedCount ?? pages.length)} >>`,
  );
  objects.set(
    3,
    `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica ${toUnicode ? '/ToUnicode 4 0 R' : ''} >>`,
  );
  objects.set(4, stream(toUnicode ? toUnicodeCMap(toUnicode) : ''));
  // The page objects come first, then one text object per page.
  pages.forEach((text, index) => {
    const content = pageObjectBase + pages.length + index;

    objects.set(
      pageObjectBase + index,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${String(content)} 0 R ${spec.pageExtra ?? ''} >>`,
    );
    objects.set(content, stream(contentOf(text)));
  });
  extraObjects.forEach((body, index) => objects.set(FIRST_EXTRA_OBJECT + index, body));

  return assemble({
    objects,
    trailerExtra,
    trailing: spec.trailingBytes ?? '',
    xrefStream: spec.xrefStream ?? false,
  });
}

function assemble(params: {
  objects: Map<number, string>;
  trailerExtra: string;
  trailing: string;
  xrefStream: boolean;
}): Buffer {
  const { objects, trailerExtra, trailing } = params;
  const numbers = [...objects.keys()].sort((first, second) => first - second);
  const size = (numbers.at(-1) ?? 0) + 1;
  const offsets = new Map<number, number>();
  let out = '%PDF-1.7\n%\u00e2\u00e3\u00cf\u00d3\n';

  for (const number of numbers) {
    offsets.set(number, out.length);
    out += `${String(number)} 0 obj\n${objects.get(number) ?? ''}\nendobj\n`;
  }

  const xrefAt = out.length;

  if (params.xrefStream) {
    // The table's place is taken by a cross-reference stream object whose dictionary holds the
    // trailer entries; its data is a placeholder, enough for what inspects the bytes, not a parser.
    out += `${String(size)} 0 obj\n<< /Type /XRef /Size ${String(size + 1)} /W [1 2 1] /Root 1 0 R ${trailerExtra} /Length 4 >>\nstream\nxxxx\nendstream\nendobj\n`;
    out += `startxref\n${String(xrefAt)}\n%%EOF\n${trailing}`;

    return Buffer.from(out, 'latin1');
  }

  const rows = Array.from({ length: size }, (_unused, number) => {
    const offset = offsets.get(number);

    return offset === undefined
      ? '0000000000 65535 f \n'
      : `${String(offset).padStart(10, '0')} 00000 n \n`;
  });

  out += `xref\n0 ${String(size)}\n${rows.join('')}`;
  out += `trailer\n<< /Size ${String(size)} /Root 1 0 R ${trailerExtra} >>\nstartxref\n${String(xrefAt)}\n%%EOF\n${trailing}`;

  return Buffer.from(out, 'latin1');
}
