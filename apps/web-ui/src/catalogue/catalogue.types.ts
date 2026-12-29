import type { ClipboardEvent, PointerEvent, ReactNode, RefObject } from 'react';
import type {
  ComponentId,
  ViewField,
  ViewInline,
  ViewComponentOf,
  ViewLinkTarget,
  ViewOption,
  ViewTone,
} from '@sheavly/protocol/view/view.types';
import type { ViewFrameRender } from '@sheavly/ui-react/provider/provider.types';
import type { RenderContext, WidthClass } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import type { MediaFrame } from '@sheavly/ui-runtime/frames/frames.types';

/**
 * The newest frame of each live stream, by the extension that owns it and the stream's name, which
 * a conversation's page keeps while a change of layout replaces the runtime that holds the
 * streams, so the picture is not blank until the new runtime hears one. Frames are what the
 * runtime handed over, untrusted as ever, and are checked again whenever one is drawn.
 */
export type KeptFrames = Map<string, MediaFrame>;

/** What the attribution frame of a view is called with: who the view belongs to, and the view. */
export type AttributionFrameProps = Parameters<ViewFrameRender>[0];

/**
 * What `InlineRuns` draws: a string, or runs, each with the marks and the tone it names. `plain`
 * draws a link in the runs as text with its destination and no anchor, for a place where an anchor
 * may not stand (inside a button, or a heading that is one).
 */
export type InlineRunsProps = { inline: ViewInline; plain?: boolean };

/**
 * Where a link goes and what is shown of it. An `anchor` is a destination the browser may follow
 * (`href` is the URL as it will follow it, `external` when it leaves the page); a `text` one is
 * shown and never followed. `shown` is the destination the page prints, always.
 */
export type LinkDestination =
  | { kind: 'anchor'; href: string; shown: string; external: boolean }
  | { kind: 'text'; shown: string };

/**
 * What a link draws: where it goes, and the label it has (nothing when it names none).
 * `followable: false` draws it as text with its destination even where it could be followed.
 */
export type LinkTargetProps = {
  target: ViewLinkTarget;
  children?: ReactNode;
  followable?: boolean;
};

/** One line of a log as it is drawn: its runs, already safe, and the tone it names. */
export type LogLine = { runs: ViewInline; tone: ViewTone | undefined };

/**
 * What a log draws, inline or bound: its title, the lines to show (the newest, at most 2,000) and
 * how many older ones are left out, whether the source failed, whether the view asks it to follow
 * the end, and the width class. `bound` says a live source feeds it, which is what makes the status
 * a live region from the first render.
 */
export type LogViewProps = {
  title: ViewInline | undefined;
  lines: LogLine[];
  hidden: number;
  failed: boolean;
  bound: boolean;
  follow: boolean;
  widthClass: WidthClass;
};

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

/**
 * What a form field draws: the field, the value the runtime holds for it (nothing yet is
 * `undefined`), the fixed message it was refused with, and what to do with a value the user gave
 * (`null` is a field the user cleared).
 */
export type FormFieldProps = {
  field: ViewField;
  value: unknown;
  error: string | undefined;
  onChange: (value: unknown) => void;
};

/**
 * What the control of a field draws: the tokens the catalogue derived for its `id` and `name`, the
 * ids of what describes it, and whether it is refused. None of them is a string of a view.
 */
export type FieldControlProps = {
  field: ViewField;
  value: unknown;
  onChange: (value: unknown) => void;
  inputToken: string;
  nameToken: string;
  describedBy: string | undefined;
  invalid: boolean;
};

/**
 * What one option of a group draws: a radio or a checkbox in the group named by `nameToken`, with
 * its label and description, and whether it is picked.
 */
export type OptionControlProps = {
  kind: 'radio' | 'checkbox';
  option: ViewOption;
  nameToken: string;
  checked: boolean;
  onChange: () => void;
};

type TableOfView = ViewComponentOf<'table'>;

/** The parts of a table the wire gives: a column, a row, what a cell holds and how it is sorted. */
export type ColumnOfTable = TableOfView['columns'][number];
export type RowOfTable = TableOfView['rows'][number];
export type CellOfTable = RowOfTable['cells'][string];
export type SortOfTable = NonNullable<TableOfView['sort']>;

/**
 * What a cell is formatted from: a number or a text, the format of its column (any word: one that
 * is not a format is shown as text), and the locale and zone to write it in (the reader's own
 * when absent).
 */
export type CellFormatParams = {
  value: number | string;
  format: unknown;
  locale?: string;
  timeZone?: string;
};

/**
 * What an active table does: the sort it shows, whether its action is in flight, the fixed
 * message of its failure, and what a press on a sortable heading or a page button does. A table
 * without an id has none of this and is drawn inert.
 */
export type TableControls = {
  pending: boolean;
  error: string | undefined;
  onSort: (key: string) => void;
  onPage: (direction: 'next' | 'prev') => void;
};

/** What the page buttons of a table draw: its paging, and the controls that say what a press does. */
export type TablePagerProps = {
  paging: NonNullable<TableOfView['paging']>;
  controls: TableControls;
};

/** What the grid of a table draws: the table, the render context, the sort to show and the controls, if it has any. */
export type TableGridProps = {
  component: TableOfView;
  context: RenderContext<ReactNode>;
  sort: SortOfTable | undefined;
  controls: TableControls | undefined;
};

/** What `useMediaStage` hands a live picture: the element its positions are measured against, and its pointer and paste handlers. */
export type MediaStageInput = {
  ref: RefObject<HTMLButtonElement | null>;
  props: {
    onPointerDown: (event: PointerEvent<HTMLElement>) => void;
    onPointerUp: (event: PointerEvent<HTMLElement>) => void;
    onPointerMove: (event: PointerEvent<HTMLElement>) => void;
    onPointerLeave: (event: PointerEvent<HTMLElement>) => void;
    onPointerCancel: (event: PointerEvent<HTMLElement>) => void;
    onContextMenu: (event: { preventDefault: () => void }) => void;
    onPaste: (event: ClipboardEvent<HTMLElement>) => void;
  };
};

/** Which modifier keys an event of the browser holds: all that the wire's `mods` is made from. */
type PressedKeys = { shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean };

/** Where the picture of a media component is on the screen, to turn a position into a fraction of it. */
type PictureRect = { left: number; top: number; width: number; height: number };

/**
 * A pointer event of the browser, what it did, and where the picture is. `button` says which
 * button a `up` is for when the event does not (a pointer that left with a button held).
 */
export type PointerGesture = {
  phase: 'down' | 'up' | 'move';
  button?: number;
  event: PressedKeys & { clientX: number; clientY: number; button: number; buttons: number };
  rect: PictureRect;
};

/** A wheel event of the browser, and where the picture is. */
export type WheelGesture = {
  event: PressedKeys & {
    clientX: number;
    clientY: number;
    deltaX: number;
    deltaY: number;
    deltaMode: number;
  };
  rect: PictureRect;
};

/** A key event of the browser and whether it went down or up. */
export type KeyGesture = {
  phase: 'down' | 'up';
  event: PressedKeys & { key: string; code: string };
};
