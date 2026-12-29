import type { z } from 'zod';
import type {
  listBaseSchema,
  sectionBaseSchema,
  stackBaseSchema,
} from '@sheavly/protocol/view/view-component.validator';
import type {
  codeSchema,
  dividerSchema,
  imageSchema,
  kvSchema,
  linkSchema,
  logSchema,
  progressSchema,
  textSchema,
} from '@sheavly/protocol/view/view-content.validator';
import type {
  buttonSchema,
  choiceSchema,
  confirmSchema,
  formSchema,
} from '@sheavly/protocol/view/view-interaction.validator';
import type { mediaSchema } from '@sheavly/protocol/view/view-media.validator';
import type { tableSchema } from '@sheavly/protocol/view/view-table.validator';
import type { authoredLogLineSchema, authoredMarkdownSchema } from './authoring.validator.js';

/** A `markdown` component: prose in CommonMark + GFM that `normaliseView` expands to core components. */
export type AuthoredMarkdown = z.input<typeof authoredMarkdownSchema>;

/** A raw log line: `text` may hold escape sequences, which `normaliseView` removes. */
export type AuthoredLogLine = z.infer<typeof authoredLogLineSchema>;

// What an author writes is the INPUT of the wire schemas (`z.input`): the same shapes with plain
// strings where the wire brands an id, so a literal `'rerun'` is a valid `id`.
export type AuthoredDivider = z.input<typeof dividerSchema>;
export type AuthoredText = z.input<typeof textSchema>;
export type AuthoredCode = z.input<typeof codeSchema>;
export type AuthoredTable = z.input<typeof tableSchema>;
export type AuthoredKv = z.input<typeof kvSchema>;
export type AuthoredProgress = z.input<typeof progressSchema>;
export type AuthoredLink = z.input<typeof linkSchema>;
export type AuthoredImage = z.input<typeof imageSchema>;
export type AuthoredButton = z.input<typeof buttonSchema>;
export type AuthoredForm = z.input<typeof formSchema>;
export type AuthoredChoice = z.input<typeof choiceSchema>;
export type AuthoredConfirm = z.input<typeof confirmSchema>;

/** The extended `media` component: the wire shape, which an extension opts into with `ui.proposed`. */
export type AuthoredMedia = z.input<typeof mediaSchema>;

/**
 * A `log` as an author writes it: `lines` are raw, and `ansi` says how their SGR sequences are
 * read (`strip` when absent). With a bound `source` it is the wire log, unchanged.
 */
export type AuthoredLog = Omit<z.input<typeof logSchema>, 'lines'> & { lines?: AuthoredLogLine[] };

/** A container whose children may again be authoring shapes. */
export type AuthoredStack = z.input<typeof stackBaseSchema> & { children: AuthoredComponent[] };

export type AuthoredSection = z.input<typeof sectionBaseSchema> & {
  children: AuthoredComponent[];
};

export type AuthoredList = z.input<typeof listBaseSchema> & { items: AuthoredComponent[] };

/**
 * What an author writes: the wire components, with the containers' children (and a `log`'s
 * lines) in their authoring form. This is the one union later authoring shapes join: a `markdown`
 * or a `diff` is added as a member here, with the rule that expands it (`normalise/`), and
 * nothing else about the union changes.
 */
export type AuthoredComponent =
  | AuthoredStack
  | AuthoredSection
  | AuthoredList
  | AuthoredLog
  | AuthoredMarkdown
  | AuthoredDivider
  | AuthoredText
  | AuthoredCode
  | AuthoredTable
  | AuthoredKv
  | AuthoredProgress
  | AuthoredLink
  | AuthoredImage
  | AuthoredButton
  | AuthoredForm
  | AuthoredChoice
  | AuthoredConfirm
  | AuthoredMedia;
