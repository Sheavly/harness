/**
 * One part of a test zip. `data` is its content. The rest says how it is written, so a test can
 * make the files a hostile sender would: a part whose directory lies about its size (`declared*`),
 * one whose local header names another file (`localName`), flags (bit 0 is encryption), or data
 * already compressed (`packed`, for one too large to hold in memory twice).
 */
export type TestZipEntry = {
  name: string;
  data: Buffer | string;
  method?: 'deflate' | 'stored';
  flags?: number;
  declaredUncompressed?: number;
  declaredCompressed?: number;
  localName?: string;
  packed?: Buffer;
};

/** A cell of a test sheet: a plain value, or what a workbook can say about a cell besides. */
export type TestCell =
  | string
  | number
  | boolean
  | null
  | { formula: string; value?: string | number }
  | { date: number }
  | { datetime: number }
  | { inline: string }
  | { error: string }
  | { rich: string[]; phonetic?: string }
  | { raw: string };

/** A sheet of a test workbook: its rows, or the raw XML a hostile one needs. */
export type TestSheet = {
  name: string;
  rows?: TestCell[][];
  hidden?: boolean | 'veryHidden';
  /** Replaces the rows: the XML inside `<sheetData>`. */
  sheetData?: string;
  /** The XML before `<sheetData>`, such as a `<dimension>`. */
  head?: string;
  /** The XML after `</sheetData>`, such as `<mergeCells>`. */
  tail?: string;
};

export type TestWorkbook = {
  sheets: TestSheet[];
  date1904?: boolean;
  /** Parts added to the zip (a `vbaProject.bin`, a part that replaces one of the workbook's own, left out with `omit`). */
  extra?: TestZipEntry[];
  /** Parts of the workbook's own left out of the zip, by name. */
  omit?: string[];
  /** Replaces the whole `xl/sharedStrings.xml`. */
  sharedStringsXml?: string;
  /** Replaces the whole `xl/workbook.xml`. */
  workbookXml?: string;
};
