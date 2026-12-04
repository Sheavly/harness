// Part of what the worker thread runs: see zip-directory.utils.ts for why it imports `.ts` siblings.
import { SHARED_STRINGS_MAX_CHARS, SHARED_STRINGS_MAX_COUNT } from './spreadsheet.constants.ts';
import type { SharedStrings, XmlScanBudget } from './spreadsheet.types.ts';
import { cellText } from './cell-text.utils.ts';
import { scanXml } from './xml-scan.utils.ts';

/**
 * The shared strings of a workbook (`xl/sharedStrings.xml`), in order, each as a cell shows it.
 * A rich text string is its runs joined; the phonetic guide (`rPh`) is left out. What the file
 * states about itself (`count`, `uniqueCount`) is never read: the strings are counted as they
 * come, and the first `SHARED_STRINGS_MAX_COUNT` of them, or as many as hold
 * `SHARED_STRINGS_MAX_CHARS` characters, are kept; the rest are `truncated`, and a cell that points
 * at one that was not kept is empty. So a file that declares five million strings costs what a
 * million cost. `undefined` for a document the scanner refuses (a DOCTYPE, a bound passed): the
 * workbook is refused with it, never read in part.
 */
export function readSharedStrings(params: {
  data: Buffer;
  maxCellChars: number;
  budget?: XmlScanBudget | undefined;
}): SharedStrings | undefined {
  const { data, maxCellChars, budget } = params;
  const strings: string[] = [];
  let parts: string[] = [];
  let partsLength = 0;
  let phonetic = 0;
  let inString = false;
  let inText = false;
  let totalChars = 0;
  let truncated = false;

  const finishString = (): boolean => {
    const text = cellText({ raw: parts.join(''), maxChars: maxCellChars });

    strings.push(text);
    totalChars += text.length;
    inString = false;
    parts = [];
    partsLength = 0;
    truncated = strings.length >= SHARED_STRINGS_MAX_COUNT || totalChars > SHARED_STRINGS_MAX_CHARS;

    return truncated;
  };

  const { end } = scanXml({
    data,
    budget,
    handlers: {
      onOpen: (tag) => {
        if (tag.name === 'si') inString = true;
        else if (tag.name === 'rPh') phonetic += 1;
        else if (tag.name === 't') inText = inString && phonetic === 0;

        return false;
      },
      onClose: (name) => {
        if (name === 'si') return finishString();

        if (name === 'rPh') phonetic = Math.max(0, phonetic - 1);
        else if (name === 't') inText = false;

        return false;
      },
      onText: (text) => {
        // Past a cell's worth the rest is never shown: not kept, so one string cannot grow.
        if (inText && partsLength <= maxCellChars) {
          parts.push(text);
          partsLength += text.length;
        }

        return false;
      },
    },
  });

  // A scan that hit its work limit read the strings before it: the rest are missing, as past the count.
  return end === 'refused' ? undefined : { strings, truncated: truncated || end === 'limit' };
}
