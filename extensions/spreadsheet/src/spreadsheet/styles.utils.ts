// Part of what the worker thread runs: see zip-directory.utils.ts for why it imports `.ts` siblings.
import { STYLES_MAX_FORMATS } from './spreadsheet.constants.ts';
import type { XmlScanBudget } from './spreadsheet.types.ts';
import { isDateFormat } from './number-format.utils.ts';
import { scanXml } from './xml-scan.utils.ts';

/**
 * The cell styles of a workbook (`xl/styles.xml`) whose number format is a date or a time, by their
 * index in `cellXfs` (what a cell's `s` attribute names). Nothing else of the styles is read: no
 * font, fill, border or theme. At most `STYLES_MAX_FORMATS` styles are read; a cell with a style
 * past that is not a date. `undefined` for a document the scanner refuses: the workbook is refused
 * with it.
 */
export function readDateStyles(params: {
  data: Buffer;
  budget?: XmlScanBudget | undefined;
}): ReadonlySet<number> | undefined {
  const { data, budget } = params;
  const codes = new Map<number, string>();
  const dates = new Set<number>();
  let inStyles = false;
  let count = 0;

  const { end } = scanXml({
    data,
    budget,
    handlers: {
      onOpen: (tag) => {
        if (tag.name === 'numFmt' && codes.size < STYLES_MAX_FORMATS) {
          codes.set(Number(tag.attributes.get('numFmtId')), tag.attributes.get('formatCode') ?? '');
        } else if (tag.name === 'cellXfs') {
          inStyles = true;
        } else if (tag.name === 'xf' && inStyles) {
          const id = Number(tag.attributes.get('numFmtId'));

          if (isDateFormat({ id, code: codes.get(id) })) dates.add(count);

          count += 1;
        }

        return count >= STYLES_MAX_FORMATS;
      },
      // The cell styles are the last part read: what follows them is of no use here.
      onClose: (name) => name === 'cellXfs',
      onText: () => false,
    },
  });

  // Styles read in part would show dates as numbers, silently: a scan past its limit refuses.
  return end === 'refused' || end === 'limit' ? undefined : dates;
}
