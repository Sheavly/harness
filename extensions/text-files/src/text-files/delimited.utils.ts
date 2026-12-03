import { invalidAttachment } from './invalid.utils.js';
import { DELIMITERS_BY_MEDIA_TYPE } from './text-files.constants.js';
import type { DelimitedShape } from './text-files.types.js';

/** Where a scan is: inside quotes or not, and what the record being read holds so far. */
type ScanState = {
  inQuotes: boolean;
  atFieldStart: boolean;
  hasContent: boolean;
  fields: number;
  records: number;
  columns: number;
};

function endRecord(state: ScanState): void {
  // A blank line is not a record; a line of only delimiters is one with empty fields.
  if (state.hasContent) {
    state.records += 1;

    if (state.records === 1) state.columns = state.fields;
  }

  state.hasContent = false;
  state.atFieldStart = true;
  state.fields = 1;
}

/** Reads one character inside a quoted field and returns how far to move (a doubled quote is one). */
function stepQuoted(params: { state: ScanState; text: string; index: number }): number {
  const { state, text, index } = params;

  if (text[index] !== '"') return 1;

  if (text[index + 1] === '"') return 2;

  state.inQuotes = false;

  return 1;
}

/** Reads one character outside quotes and returns how far to move (CRLF is one break). */
function stepOpen(params: {
  state: ScanState;
  text: string;
  index: number;
  delimiter: string;
}): number {
  const { state, text, index, delimiter } = params;
  const char = text[index];

  if (char === '"' && state.atFieldStart) {
    state.inQuotes = true;
    state.hasContent = true;
    state.atFieldStart = false;
  } else if (char === delimiter) {
    state.fields += 1;
    state.hasContent = true;
    state.atFieldStart = true;
  } else if (char === '\n' || char === '\r') {
    endRecord(state);

    return char === '\r' && text[index + 1] === '\n' ? 2 : 1;
  } else {
    // A quote inside an unquoted field is data, as most writers produce it.
    state.hasContent = true;
    state.atFieldStart = false;
  }

  return 1;
}

/** Reads `text` as delimited records, stopping after `maxRecords`; `inQuotes` says a quote never closed. */
function scan(params: { text: string; delimiter: string; maxRecords: number }) {
  const { text, delimiter, maxRecords } = params;
  const state: ScanState = {
    inQuotes: false,
    atFieldStart: true,
    hasContent: false,
    fields: 1,
    records: 0,
    columns: 0,
  };
  let index = 0;

  while (index < text.length && state.records < maxRecords) {
    index += state.inQuotes
      ? stepQuoted({ state, text, index })
      : stepOpen({ state, text, index, delimiter });
  }

  if (state.records < maxRecords) endRecord(state);

  return state;
}

/** The delimiter among `candidates` that gives the first record the most columns (the first wins a tie). */
function detectDelimiter(params: { text: string; candidates: readonly string[] }): string {
  const { text, candidates } = params;
  let best = { delimiter: candidates[0] ?? ',', columns: 0 };

  for (const delimiter of candidates) {
    const { columns } = scan({ text, delimiter, maxRecords: 1 });

    if (columns > best.columns) best = { delimiter, columns };
  }

  return best.delimiter;
}

/**
 * The shape of delimited text: the delimiter its media type allows that splits the header most,
 * then every record counted in one pass. Ragged rows are accepted (real files have them); a quote
 * that is never closed is not, since it would swallow the rest of the file into one field.
 *
 * @throws AttachmentError `invalid_attachment` for unbalanced quotes or no record at all.
 */
export function delimitedShape(params: { text: string; mediaType: string }): DelimitedShape {
  const { text, mediaType } = params;
  const candidates = DELIMITERS_BY_MEDIA_TYPE[mediaType] ?? [','];
  const delimiter = detectDelimiter({ text, candidates });
  const { records, columns, inQuotes } = scan({ text, delimiter, maxRecords: Infinity });

  if (inQuotes) {
    throw invalidAttachment({
      message: 'A quoted field is never closed: the quotes are unbalanced.',
    });
  }

  if (records === 0) throw invalidAttachment({ message: 'The file holds no records.' });

  return { delimiter, records, columns };
}
