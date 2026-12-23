/** The 16 core components: every UI implements all of them. */
export const CORE_COMPONENT_TYPES = [
  'stack',
  'section',
  'divider',
  'text',
  'code',
  'list',
  'table',
  'kv',
  'progress',
  'link',
  'image',
  'log',
  'button',
  'form',
  'choice',
  'confirm',
] as const;

/**
 * The extended components, reserved by name. Those in `WIRE_EXTENDED_COMPONENT_TYPES` have their
 * schema on the wire; every other name is KNOWN here but not yet on the wire (its schema lands
 * with a later issue), so this version treats it like any other unknown type: the fallback
 * algorithm shows `fallback`, else `alt`, else a muted marker, never its children.
 */
export const EXTENDED_COMPONENT_TYPES = [
  'row',
  'columns',
  'group',
  'badge',
  'metric',
  'tree',
  'tabs',
  'diff',
  'chart',
  'media',
  'embed',
] as const;

/**
 * The extended components that have a schema on the wire, and so a degradation (`degrade`). A
 * type here is validated like a core one and is never an opaque node.
 */
export const WIRE_EXTENDED_COMPONENT_TYPES = ['media'] as const;

/** How mature a component is: a `proposed` one needs an opt-in, a `deprecated` one still works. */
export const CATALOGUE_STATUSES = ['stable', 'proposed', 'deprecated'] as const;

/** Maximum serialized bytes of one view's root. */
export const MAX_VIEW_BYTES = 49_152;

/** Maximum depth of one view: the root is depth 1. */
export const MAX_VIEW_DEPTH = 8;

/** Maximum components of one view; a table's rows count. */
export const MAX_VIEW_COMPONENTS = 500;

/** Maximum issues one validation reports. */
export const MAX_VIEW_ISSUES = 20;

/**
 * The issue code of a component of a type this version does not know where only a core one fits.
 * The views schemas report every view issue with its code AS the zod issue message, on purpose, so
 * a reader that holds only a zod error can tell this refusal from a malformed view; a test of the
 * channel schemas pins it.
 */
export const UNKNOWN_COMPONENT_CODE = 'unknown_component';

/** What a validation can say is wrong. Later issues add codes; a value is never part of an issue. */
export const VIEW_ISSUE_CODES = [
  'invalid_type',
  'too_big',
  'too_deep',
  'too_many_components',
  'duplicate_id',
  UNKNOWN_COMPONENT_CODE,
] as const;

export const MAX_STACK_CHILDREN = 100;
export const MAX_SECTION_ACTIONS = 4;
export const MAX_LIST_ITEMS = 200;
export const MAX_KV_ITEMS = 64;
export const MAX_TABLE_COLUMNS = 16;
export const MAX_TABLE_ROWS = 500;
export const MAX_ROW_ACTIONS = 3;
export const MAX_COLUMN_LABEL_CHARS = 64;
export const MAX_CODE_HIGHLIGHTS = 32;
export const MAX_LINK_LABEL_CHARS = 200;
export const MAX_IMAGE_ALT_CHARS = 500;
export const MAX_LOG_LINES = 500;
export const MAX_LOG_LINE_RUNS = 32;
export const MAX_LOG_TAIL = 10_000;
export const MAX_BUTTON_LABEL_CHARS = 64;
export const MAX_FORM_FIELDS = 32;
export const MAX_CHOICE_OPTIONS = 12;
export const MAX_OPTION_VALUE_CHARS = 128;
export const MAX_OPTION_LABEL_CHARS = 64;
export const MAX_CONFIRM_LABEL_CHARS = 32;

export const STACK_GAPS = ['none', 'small', 'normal'] as const;
export const COLLAPSIBLE_STATES = ['open', 'closed'] as const;
export const TEXT_WRAPS = ['wrap', 'truncate'] as const;
export const COLUMN_ALIGNS = ['start', 'end', 'center'] as const;
export const COLUMN_FORMATS = ['text', 'number', 'percent', 'bytes', 'duration', 'time'] as const;
export const SORT_DIRECTIONS = ['asc', 'desc'] as const;
export const PROGRESS_STATES = ['running', 'paused', 'done', 'failed'] as const;
export const IMAGE_SIZES = ['small', 'medium', 'full'] as const;
export const LOG_ANSI_MODES = ['strip', 'sgr'] as const;
export const BUTTON_STYLES = ['default', 'primary', 'subtle', 'danger'] as const;
export const CONFIRM_TONES = ['warning', 'danger'] as const;
