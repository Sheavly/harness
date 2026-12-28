import type { z } from 'zod';
import type { actionRefSchema } from '@sheavly/protocol/view/view.validator';
import type {
  AuthoredButton,
  AuthoredChoice,
  AuthoredCode,
  AuthoredComponent,
  AuthoredConfirm,
  AuthoredDivider,
  AuthoredForm,
  AuthoredImage,
  AuthoredKv,
  AuthoredList,
  AuthoredLog,
  AuthoredMarkdown,
  AuthoredMedia,
  AuthoredProgress,
  AuthoredSection,
  AuthoredStack,
  AuthoredTable,
  AuthoredText,
  AuthoredLink,
} from '../authoring/authoring.types.js';

/** What a component triggers: an action's name and an optional static payload. */
export type ActionRef = z.input<typeof actionRefSchema>;

/** An action as a builder takes it: a name alone (`'rerun-failed'`) or the whole reference. */
export type ActionInput = string | ActionRef;

/**
 * What a container builder takes as a child. The falsy ones are dropped, so
 * `cond && ui.button(...)`, `maybe ?? undefined` and `count && ui.text(...)` (a count of 0)
 * need no filtering.
 */
export type Child = AuthoredComponent | false | null | undefined | 0 | '';

export type StackProps = Omit<AuthoredStack, 'type' | 'children'>;
export type SectionProps = Omit<AuthoredSection, 'type' | 'children'>;
export type ListProps = Omit<AuthoredList, 'type' | 'items'>;
export type DividerProps = Omit<AuthoredDivider, 'type'>;
export type TextProps = Omit<AuthoredText, 'type'>;
export type CodeProps = Omit<AuthoredCode, 'type'>;
export type TableProps = Omit<AuthoredTable, 'type'>;
export type KvProps = Omit<AuthoredKv, 'type'>;
export type ProgressProps = Omit<AuthoredProgress, 'type'>;
export type LinkProps = Omit<AuthoredLink, 'type'>;
export type ImageProps = Omit<AuthoredImage, 'type'>;
export type LogProps = Omit<AuthoredLog, 'type'>;
/** A markdown component's props: its `source`, and its `id` and `alt`. */
export type MarkdownProps = Omit<AuthoredMarkdown, 'type'>;
export type ButtonProps = Omit<AuthoredButton, 'type' | 'action'> & { action: ActionInput };
export type ChoiceProps = Omit<AuthoredChoice, 'type' | 'action'> & { action: ActionInput };
export type ConfirmProps = Omit<AuthoredConfirm, 'type'>;

/** A media component's props; the `action` of its `input` may be a name alone. */
export type MediaProps = Omit<AuthoredMedia, 'type' | 'input'> & {
  input?: Omit<NonNullable<AuthoredMedia['input']>, 'action'> & { action: ActionInput };
};

/** A form's submit and cancel, with their actions in the shorthand a builder takes. */
export type FormProps = Omit<AuthoredForm, 'type' | 'submit' | 'cancel'> & {
  submit: { label: string; action: ActionInput };
  cancel?: { label: string; action?: ActionInput };
};

/** The shape of a column of `ui.table`. */
export type TableColumn = AuthoredTable['columns'][number];

/** What a table cell holds: a scalar, runs, or a text, progress or link. */
export type TableCell = AuthoredTable['rows'][number]['cells'][string];

/**
 * A column of `ui.table.fromRows`: a full column, or just its key (the label is then the key).
 */
export type RowColumn = string | TableColumn;

/** One data row of `ui.table.fromRows`: a value for each column key it has. */
export type DataRow = Readonly<Record<string, TableCell | undefined>>;

/** What `ui.table.fromRows` takes besides the rows and columns: the table's other props. */
export type FromRowsOptions = Omit<TableProps, 'columns' | 'rows'> & {
  /** The id of each row (a table's rows need one); `r<index>` when absent. */
  rowId?: (row: DataRow, index: number) => string;
};
