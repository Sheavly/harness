import { describe, expectTypeOf, it } from 'vitest';
import type { SafeText } from '../../render/terminal-text.types.js';
import type { flashSegments, statusViewSegments } from '../view-segments.utils.js';
import type {
  StatusSegment,
  StatusViews,
  ViewSegmentText,
  ViewStatusSegment,
} from '../tui.types.js';

/** These checks run in `tsc --noEmit`: a type test that fails is a compile error, not a failed `it`. */
describe('the status line segments made from views', () => {
  it('hold SafeText: a raw string is refused where a view segment is built', () => {
    expectTypeOf<ViewStatusSegment['parts'][number]['text']>().toEqualTypeOf<SafeText>();
    expectTypeOf<string>().not.toExtend<ViewStatusSegment['parts'][number]['text']>();
    expectTypeOf<StatusViews['status'][number]>().toEqualTypeOf<ViewStatusSegment>();
    expectTypeOf<StatusViews['flash'][number]>().toEqualTypeOf<ViewStatusSegment>();
    expectTypeOf<{ priority: number; parts: { text: string; tone: 'secondary' }[] }>().not.toExtend<
      StatusViews['status'][number]
    >();
    expectTypeOf<Parameters<typeof statusViewSegments>[0]>().toEqualTypeOf<
      readonly ViewSegmentText[]
    >();
    expectTypeOf<Parameters<typeof flashSegments>[0]>().toEqualTypeOf<
      ViewSegmentText | undefined
    >();
    expectTypeOf<ViewSegmentText['text']>().toEqualTypeOf<SafeText>();
    expectTypeOf<ReturnType<ViewSegmentText['cut']>>().toEqualTypeOf<SafeText | undefined>();
  });

  it('are still segments of the status line', () => {
    expectTypeOf<ViewStatusSegment>().toExtend<StatusSegment>();
  });
});
