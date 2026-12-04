import type { OutcomeCache } from '@sheavly/worker-pool/worker-pool/outcome-cache.service';
import type { WorkerPool } from '@sheavly/worker-pool/worker-pool/worker-pool.service';
import type {
  WorkerRead,
  WorkerResourceLimits,
} from '@sheavly/worker-pool/worker-pool/worker-pool.types';
import type { WorkerReader } from '@sheavly/worker-pool/worker-pool/worker-reader.service';
import type { SPREADSHEET_FAILURE_CACHEABLE } from './spreadsheet.constants.js';

/** One part of a zip, as its directory states it: nothing of it is read or trusted yet. */
export type ZipEntry = {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  /** Where the part's local header starts, and where its data does (after the header's own name and extra). */
  localOffset: number;
  dataOffset: number;
};

/** A zip's directory: its parts, and where the data of the parts ends (where the directory starts). */
export type ZipDirectory = { entries: ZipEntry[]; dataEnd: number };

/** Why a zip's directory is refused, checked without inflating anything. */
export type ZipProblem =
  'not_zip' | 'damaged' | 'encrypted' | 'unsupported' | 'unsafe' | 'bad_name';

/** What reading a directory gives: the directory, or why not. */
export type ZipDirectoryRead =
  { ok: true; directory: ZipDirectory } | { ok: false; problem: ZipProblem };

/** What reading one part of a workbook gives: its inflated bytes, or why there are none (no such part, a part that is not what the directory declared, or the worker's inflate budget spent). */
export type PartRead =
  { part: 'ok'; data: Buffer } | { part: 'missing' } | { part: 'damaged' } | { part: 'budget' };

/** The caps a read is held to: the caller's, so a test can shrink them. */
export type SpreadsheetLimits = {
  maxSheets: number;
  maxRows: number;
  maxColumns: number;
  maxCellChars: number;
  maxChars: number;
};

/** What the worker is handed through `workerData`. */
export type SpreadsheetWorkerInput = { bytes: Uint8Array; limits: SpreadsheetLimits };

/** Every way a read fails; `SPREADSHEET_FAILURE_CACHEABLE` says which say something about the file. */
export type SpreadsheetFailureStatus = keyof typeof SPREADSHEET_FAILURE_CACHEABLE;

/**
 * How a read ended, as the pool answers it. `ok` holds the text. `unreadable` is the reader's
 * verdict on the file (a damaged part, an XML document that is refused, a size past a bound);
 * `timeout`, `memory` and `failed` (a worker that crashed, left or sent what could not be read)
 * are about this attempt.
 */
export type SpreadsheetWorkerOutput =
  { status: 'ok'; text: string } | { status: SpreadsheetFailureStatus };

/** The failures that say something about the file: the ones kept. */
export type SpreadsheetCacheableFailure = {
  [Status in SpreadsheetFailureStatus]: (typeof SPREADSHEET_FAILURE_CACHEABLE)[Status] extends true
    ? Status
    : never;
}[SpreadsheetFailureStatus];

/** What the cache keeps for a file: its text form, or why it has none. Never a thrown error. */
export type SpreadsheetOutcome = { text: string } | { failure: SpreadsheetCacheableFailure };

/** What a read of a file gives: an outcome that holds for the file, or `retry` for one that does not. */
export type SpreadsheetRead = WorkerRead<SpreadsheetOutcome>;

/** The reader of workbooks: the shared reader over the pool, with the spreadsheet worker and its cache. */
export type SpreadsheetReader = WorkerReader<
  Uint8Array,
  SpreadsheetWorkerOutput,
  SpreadsheetOutcome
>;

/**
 * What a spreadsheet reader is made with besides the shared pool: `SPREADSHEET_*` constants are
 * the defaults and a test passes smaller ones.
 */
export type SpreadsheetReaderSettings = {
  /** The pool the reader runs on, shared with every other reader of the process; absent, its own. */
  pool?: WorkerPool | undefined;
  deadlineMs?: number | undefined;
  limits?: SpreadsheetLimits | undefined;
  resourceLimits?: WorkerResourceLimits | undefined;
  /** The worker file; absent, the one beside this code (source or built). */
  workerUrl?: URL | undefined;
  cache?: OutcomeCache<SpreadsheetOutcome> | undefined;
  /** How long a timeout is remembered (`SPREADSHEET_CACHE_TIMEOUT_MS` by default); `0` for never. */
  cacheTimeoutMs?: number | undefined;
};

/**
 * What an app may choose for the extension. `reader` is the process's one reader
 * (`createSpreadsheetReader`): every extension given it shares its pool and cache, and the app
 * that made it closes it. Absent, the extension makes its own and closes it when it deactivates.
 */
export type SpreadsheetExtensionOptions = { reader?: SpreadsheetReader | undefined };

/** The facts a workbook keeps, from its zip directory alone. */
export type SpreadsheetFacts = { entries: number; sheets?: number };

/** An opening tag as the scanner reads it: its local name, its attributes (decoded) and whether it closes itself. */
export type XmlTag = {
  name: string;
  attributes: ReadonlyMap<string, string>;
  selfClosing: boolean;
};

/**
 * What the scanner tells its caller as it goes. Each returns `true` to stop the scan (everything
 * wanted has been read), `false` to go on.
 */
export type XmlHandlers = {
  onOpen: (tag: XmlTag) => boolean;
  onClose: (name: string) => boolean;
  /** The decoded text of one text node (at most `XML_MAX_TEXT_BYTES` of it), or one CDATA section. */
  onText: (text: string) => boolean;
};

/**
 * The work scans may do, as what is left: the pieces of markup they may visit and the bytes they
 * may pass. A scan spends what it used from the budget it is given, so scans that share one (every
 * part of a workbook) are bounded together.
 */
export type XmlScanBudget = { items: number; bytes: number };

/**
 * How a scan ended, where, and how many pieces of markup it visited: `refused` is a document the
 * scanner will not read (a DOCTYPE, a bound passed, a tag cut short, UTF-16); `limit` one that
 * has more than `XmlScanBudget` lets it read (what came before was told).
 */
export type XmlScanEnd = {
  end: 'done' | 'stopped' | 'refused' | 'limit';
  position: number;
  items: number;
};

/** A cell as the worksheet's XML states it: its type (`t`), its style (`s`), its value, formula and inline text. */
export type RawCell = {
  type: string | undefined;
  style: number;
  value: string;
  formula: string;
  inline: string;
};

/** What a worksheet is read with: the workbook's strings, date styles and date system, and the caps. */
export type SheetContext = {
  shared: SharedStrings;
  dateStyles: ReadonlySet<number>;
  date1904: boolean;
  maxRows: number;
  maxColumns: number;
  maxCellChars: number;
  /** The characters the text may still take in all; a sheet stops once its lines pass it. */
  budgetChars: number;
  /** The cells the workbook may still have read in all; a sheet stops once it has read that many. */
  maxCells: number;
  /** The pieces of markup and the bytes this sheet may be scanned for: what is left of the workbook's, at most the sheet's. Spent by the read. */
  scan: XmlScanBudget;
};

/** Where a worksheet's text goes: a cell's value, its formula, or its inline string. */
export type SheetCapture = 'value' | 'formula' | 'inline';

/** The state of one worksheet's read: the cell and row being read, and what has been kept. */
export type SheetState = {
  cell: RawCell | undefined;
  column: number | undefined;
  capture: SheetCapture | undefined;
  inInline: boolean;
  phonetic: number;
  row: Map<number, string>;
  nextColumn: number;
  /** How many cells of the row being read were looked at: a row shows at most `maxColumns`. */
  rowShown: number;
  widest: number;
  lines: string[];
  chars: number;
  scannedRows: number;
  scannedCells: number;
  /** A row opened past `maxRows` or past the rows a grid has: the read stopped there. */
  rowLimit: boolean;
  /** More cells, markup or bytes than the sheet may be read for: the read stopped there. */
  scanLimit: boolean;
  spent: boolean;
};

/** One worksheet's reading: its rows (first ones), and what was left out. */
export type SheetReading = {
  lines: string[];
  omittedRows: number;
  omittedColumns: number;
  /** How many cells were read, empty ones too: what the workbook's cell budget is spent on. */
  scannedCells: number;
  /** The markup visited and the bytes passed: what the workbook's scan budgets are spent on. */
  scannedItems: number;
  scannedBytes: number;
  /** The read stopped at a cap on the work (cells, markup or bytes), so the rest of the sheet is not shown. */
  scanLimit: boolean;
  /** The sheet ended because the text's total character budget ran out. */
  budgetSpent: boolean;
};

/** A sheet as the workbook lists it. */
export type SheetInfo = { name: string; hidden: boolean; relationship: string | undefined };

/** The workbook part: its sheets in order, and its date system. */
export type WorkbookInfo = { sheets: SheetInfo[]; date1904: boolean };

/** The shared strings kept, and whether some were left out. */
export type SharedStrings = { strings: string[]; truncated: boolean };
