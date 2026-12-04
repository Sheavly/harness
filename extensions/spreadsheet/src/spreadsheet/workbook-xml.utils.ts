// Part of what the worker thread runs: see zip-directory.utils.ts for why it imports `.ts` siblings.
import {
  HIDDEN_SHEET_STATES,
  RELATIONSHIPS_MAX,
  WORKBOOK_FOLDER,
  WORKBOOK_MAX_SHEET_ELEMENTS,
  WORKSHEET_RELATIONSHIP_SUFFIX,
  WORKSHEETS_FOLDER,
} from './spreadsheet.constants.ts';
import type { SheetInfo, WorkbookInfo, XmlScanBudget } from './spreadsheet.types.ts';
import { scanXml } from './xml-scan.utils.ts';

/** The relationship id a sheet names: the attribute `r:id`, whatever prefix the file binds that namespace to. */
function relationshipOf(attributes: ReadonlyMap<string, string>): string | undefined {
  for (const [name, value] of attributes) {
    if (name === 'id' || name.endsWith(':id')) return value;
  }

  return undefined;
}

/**
 * The sheets of a workbook (`xl/workbook.xml`) in the order the file lists them, each with its
 * name, whether it is hidden (`hidden` or `veryHidden`) and the relationship that says where its
 * data is; and the date system (1900, or 1904 when `date1904` says so). Defined names, external
 * references, protection and the rest of the part are not read. At most
 * `WORKBOOK_MAX_SHEET_ELEMENTS` sheets are listed, whatever the file names. `undefined` for a
 * document the scanner refuses (a DOCTYPE, a bound passed): the workbook is refused with it.
 */
export function readWorkbook(params: {
  data: Buffer;
  budget?: XmlScanBudget | undefined;
}): WorkbookInfo | undefined {
  const { data, budget } = params;
  const sheets: SheetInfo[] = [];
  let date1904 = false;
  let inSheets = false;

  const { end } = scanXml({
    data,
    budget,
    handlers: {
      onOpen: (tag) => {
        if (tag.name === 'workbookPr') {
          date1904 = ['1', 'true'].includes(tag.attributes.get('date1904') ?? '');
        } else if (tag.name === 'sheets') {
          inSheets = true;
        } else if (tag.name === 'sheet' && inSheets) {
          const state = tag.attributes.get('state') ?? '';

          sheets.push({
            name: tag.attributes.get('name') ?? '',
            hidden: (HIDDEN_SHEET_STATES as readonly string[]).includes(state),
            relationship: relationshipOf(tag.attributes),
          });
        }

        return sheets.length >= WORKBOOK_MAX_SHEET_ELEMENTS;
      },
      onClose: (name) => {
        if (name === 'sheets') inSheets = false;

        return false;
      },
      onText: () => false,
    },
  });

  return end === 'refused' || end === 'limit' ? undefined : { sheets, date1904 };
}

/** A target percent-decoded once, as a package reader does; `undefined` for a malformed escape. */
function decodeTarget(target: string): string | undefined {
  try {
    return decodeURIComponent(target);
  } catch (caughtError) {
    // A malformed escape names no part: the relationship is not followed, which is the answer.
    if (caughtError instanceof URIError) return undefined;

    throw caughtError;
  }
}

/**
 * The part a worksheet relationship's target names, resolved against the workbook's folder (after
 * percent-decoding, so `%2e%2e` and `%2F` are what they say), or `undefined` for one that leaves
 * the file or does not end under `xl/worksheets/`: a worksheet is nowhere else, and a relationship
 * that points at `[Content_Types].xml` or `xl/sharedStrings.xml` is not read as a sheet.
 */
function resolveTarget(target: string): string | undefined {
  const decoded = decodeTarget(target);

  if (decoded === undefined || decoded.includes('\\')) return undefined;

  const segments = decoded.startsWith('/') ? [] : WORKBOOK_FOLDER.split('/').filter(Boolean);

  for (const segment of decoded.split('/')) {
    if (segment === '..') {
      if (segments.pop() === undefined) return undefined;
    } else if (segment !== '.' && segment !== '') {
      segments.push(segment);
    }
  }

  const part = segments.join('/');

  return part.startsWith(WORKSHEETS_FOLDER) ? part : undefined;
}

/**
 * The worksheets a workbook's relationships point at, by relationship id, as the name of the part
 * in the zip (`xl/worksheets/sheet1.xml`). Only a relationship of the worksheet type counts, and
 * never an external one: a target that is a URL, or a path that leaves the zip, is not followed
 * (nothing here opens a link). At most `RELATIONSHIPS_MAX` are read. `undefined` for a document the
 * scanner refuses.
 */
export function readWorksheetTargets(params: {
  data: Buffer;
  budget?: XmlScanBudget | undefined;
}): ReadonlyMap<string, string> | undefined {
  const { data, budget } = params;
  const targets = new Map<string, string>();
  let seen = 0;

  const { end } = scanXml({
    data,
    budget,
    handlers: {
      onOpen: (tag) => {
        if (tag.name !== 'Relationship') return false;

        seen += 1;

        const type = tag.attributes.get('Type') ?? '';
        const id = tag.attributes.get('Id');
        const target = tag.attributes.get('Target');
        const external = tag.attributes.get('TargetMode') === 'External';

        if (id !== undefined && target !== undefined && !external) {
          const part = type.endsWith(WORKSHEET_RELATIONSHIP_SUFFIX)
            ? resolveTarget(target)
            : undefined;

          if (part !== undefined) targets.set(id, part);
        }

        return seen >= RELATIONSHIPS_MAX;
      },
      onClose: () => false,
      onText: () => false,
    },
  });

  return end === 'refused' || end === 'limit' ? undefined : targets;
}
