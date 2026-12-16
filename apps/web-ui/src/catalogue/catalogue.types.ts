import type { ReactNode } from 'react';
import type { ComponentId, ViewInline } from '@sheavly/protocol/view/view.types';
import type { ViewFrameRender } from '@sheavly/ui-react/provider/provider.types';
import type { WidthClass } from '@sheavly/ui-runtime/catalogue/catalogue.types';

/** What the attribution frame of a view is called with: who the view belongs to, and the view. */
export type AttributionFrameProps = Parameters<ViewFrameRender>[0];

/** What `InlineRuns` draws: a string, or runs, each with the marks and the tone it names. */
export type InlineRunsProps = { inline: ViewInline };

/** One line of a code block as it is drawn: its number, its safe text and whether a highlight covers it. */
export type CodeLine = { number: number; text: string; highlighted: boolean };

/** The lines of a code block that are drawn, and how many past the cap are not. */
export type CodeLines = { lines: CodeLine[]; hidden: number };

/** The heading elements a section may draw. */
export type HeadingTag = 'h2' | 'h3' | 'h4' | 'h5' | 'h6';

/**
 * What a section draws, whether it folds or not: the heading (its content differs, a plain title
 * or a disclosure button), the buttons the view gave it, the width class, and the body. The
 * tokens are what the catalogue derives for the `id` of the heading and of the body, never a
 * string of a view. `body` is given when a button controls the body, and `open` is `false` only
 * for a folded section.
 */
export type SectionShellProps = {
  tag: HeadingTag;
  headingToken: string;
  heading: ReactNode;
  actions: ReactNode[];
  widthClass: WidthClass;
  children?: ReactNode;
  body?: { token: string; open: boolean };
};

/**
 * What a section that folds draws: the component id its state is kept under, whether the view has
 * it open to begin with, the token of its body, the title the button holds, and the rest of what
 * any section draws.
 */
export type CollapsibleSectionProps = {
  id: ComponentId;
  startsOpen: boolean;
  bodyToken: string;
  title: ReactNode;
  shell: Omit<SectionShellProps, 'heading' | 'body'>;
};
