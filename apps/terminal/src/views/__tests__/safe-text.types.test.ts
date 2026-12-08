import { describe, expectTypeOf, it } from 'vitest';
import type { linkedLabel } from '../../links/links.helper.js';
import type { SafeText } from '../../render/terminal-text.types.js';
import { plainTerminalText } from '../../render/terminal-text.utils.js';
import type { codeRows } from '../code-rows.utils.js';
import { cutLine, terminalBlock, terminalLine, terminalRows } from '../safe-lines.utils.js';
import type { ViewPaintedRow } from '../view-painted.component.js';
import type { ViewRow } from '../view-row.component.js';
import type { ViewText } from '../view-text.component.js';
import type { TableCellContent } from '../views.types.js';

/** These checks run in `tsc --noEmit`: a type test that fails is a compile error, not a failed `it`. */
describe('SafeText', () => {
  it('is a string, and a string is not one', () => {
    expectTypeOf<SafeText>().toExtend<string>();
    expectTypeOf<string>().not.toExtend<SafeText>();
    expectTypeOf<`a${SafeText}b`>().not.toExtend<SafeText>();
  });

  it('is what the escaping functions make', () => {
    expectTypeOf(plainTerminalText).returns.toEqualTypeOf<SafeText>();
    expectTypeOf(terminalBlock).returns.toEqualTypeOf<SafeText>();
    expectTypeOf(terminalLine).returns.toEqualTypeOf<SafeText>();
    expectTypeOf(terminalRows).returns.toEqualTypeOf<SafeText[]>();
    expectTypeOf(cutLine).returns.toEqualTypeOf<SafeText>();
    expectTypeOf<ReturnType<typeof codeRows>['rows']>().toEqualTypeOf<SafeText[]>();
  });

  it('is all the views draw: a raw string is refused by every primitive', () => {
    expectTypeOf<Parameters<typeof ViewText>[0]['text']>().toEqualTypeOf<SafeText>();
    expectTypeOf<Parameters<typeof ViewRow>[0]['text']>().toEqualTypeOf<SafeText>();
    expectTypeOf<Parameters<typeof ViewPaintedRow>[0]['row']>().toEqualTypeOf<SafeText>();
    expectTypeOf<Parameters<typeof linkedLabel>[0]['label']>().toEqualTypeOf<SafeText>();
    expectTypeOf<Extract<TableCellContent, { kind: 'text' }>['text']>().toEqualTypeOf<SafeText>();
    expectTypeOf<string>().not.toExtend<Parameters<typeof ViewText>[0]['text']>();
    expectTypeOf<string>().not.toExtend<Parameters<typeof ViewRow>[0]['text']>();
    expectTypeOf<string>().not.toExtend<Parameters<typeof ViewPaintedRow>[0]['row']>();
  });
});
