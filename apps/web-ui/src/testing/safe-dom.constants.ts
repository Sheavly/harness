/** The namespace of every element the web UI may draw; an SVG or MathML element is another one. */
export const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';

/**
 * The only elements the catalogue may draw, from the HTML of its 16 core components: the page's
 * own structure, containers and headings (stack, section, divider, list, kv, text), a table with a
 * caption and a scroll region, code in `figure`, `pre` and `mark`, `progress`, the anchor and the
 * image, the controls of a button, form, choice and confirm (`form`, `fieldset`, `legend`,
 * `label`, `input`, `select`, `option`, `textarea`, `button`, `output`), and the inline marks of
 * the runs of a text (`strong`, `em`, `code`, `small`, `sub`, `sup`, `kbd`, `samp`, `time`, `br`,
 * `wbr`). `bdi` isolates the attribution label of a view, and `mark` a highlighted code line: both
 * are in the plan's component list. Anything else fails by default, so a new element is a reviewed
 * addition here and an unknown one (`math`, `template`, `noscript`, `dialog`, `video`, `picture`,
 * `canvas`, `portal`, `slot`, `iframe`...) is an unsafe DOM.
 */
export const ALLOWED_ELEMENTS = [
  'html',
  'head',
  'body',
  'div',
  'span',
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'section',
  'header',
  'footer',
  'nav',
  'hr',
  'br',
  'wbr',
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  'table',
  'caption',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'figure',
  'figcaption',
  'pre',
  'code',
  'mark',
  'strong',
  'em',
  'small',
  'sub',
  'sup',
  'kbd',
  'samp',
  'time',
  'bdi',
  'progress',
  'output',
  'a',
  'img',
  'form',
  'fieldset',
  'legend',
  'label',
  'input',
  'select',
  'option',
  'textarea',
  'button',
];

/**
 * The only attributes an element may carry (besides `aria-*` and `data-*`). `href` is for an anchor
 * and `src` for an image only, `tabindex` only as -1 or 0, and `type` may not make an input an image:
 * those are checked apart. `width` and `height` are not here: sizes are classes (`data-size`).
 * `novalidate` is the form's own validation switch and `decoding` is the image's. `pattern` is not
 * here: the browser compiles it as a regular expression, so a view's `(a+)+$` would hang the page,
 * and the catalogue validates in JavaScript (the runtime does) and never natively. Each of these has
 * a value rule (`safe-dom-values.fake.ts`).
 */
export const ALLOWED_ATTRIBUTES = [
  'id',
  'class',
  'role',
  'title',
  'alt',
  'lang',
  'dir',
  'href',
  'src',
  'rel',
  'target',
  'type',
  'name',
  'value',
  'placeholder',
  'checked',
  'disabled',
  'readonly',
  'required',
  'selected',
  'multiple',
  'min',
  'max',
  'step',
  'maxlength',
  'minlength',
  'for',
  'colspan',
  'rowspan',
  'scope',
  'headers',
  'open',
  'tabindex',
  'autocomplete',
  'inputmode',
  'hidden',
  'novalidate',
  'decoding',
];

/** Attribute names that are allowed by their start: ARIA and the app's own `data-*` hooks. */
export const ALLOWED_ATTRIBUTE_PREFIXES = ['aria-', 'data-'];

/** The values `tabindex` may have: a view never puts a control ahead of the others in the tab order. */
export const ALLOWED_TABINDEX = ['-1', '0'];

/** The attributes that hold a URL a browser would follow or load, in any element. */
export const URL_ATTRIBUTES = [
  'href',
  'src',
  'action',
  'formaction',
  'xlink:href',
  'poster',
  'srcset',
  'ping',
  'background',
  'data',
  'cite',
  'manifest',
];

/** Schemes that run code or carry a document: refused in any URL, however it is written. */
export const FORBIDDEN_SCHEMES = ['javascript:', 'data:', 'vbscript:'];

/** The only schemes an anchor may go to. */
export const LINK_SCHEMES = ['http:', 'https:', 'mailto:'];

/** The scheme of an image's `src`: only a blob the page made from bytes it checked. */
export const IMAGE_SCHEME = 'blob:';

/** The code points of the characters a user cannot see: bidi marks and overrides, zero-width ones and the byte order mark. */
export const INVISIBLE_RANGES = [
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x2069],
  [0xfeff, 0xfeff],
];

/** The last control character; tab, newline and carriage return are the ones that are text. */
export const LAST_CONTROL = 0x1f;
export const TEXT_CONTROLS = [0x09, 0x0a, 0x0d];
export const DELETE_CHARACTER = 0x7f;

/** The last code point of a space or control, which a browser drops from inside a URL's scheme. */
export const LAST_BLANK = 0x20;

/**
 * What an `id`, a `name`, a `for`, a `headers` and an ARIA reference may be: a token the catalogue
 * derives (a counter, a hash of the slot), never a string of a view. A view's own string in one of
 * them would let it clobber `document.location` or `document.body` (`id="location"`, `name="cookie"`).
 */
export const TOKEN_PATTERN = /^v-[a-z0-9][a-z0-9-]{0,63}$/u;

/** The attributes whose value is one such token, and those that hold a list of them. */
export const TOKEN_ATTRIBUTES = ['id', 'name', 'for'];
export const TOKEN_LIST_ATTRIBUTES = [
  'headers',
  'aria-labelledby',
  'aria-describedby',
  'aria-controls',
  'aria-owns',
  'aria-activedescendant',
  'aria-flowto',
  'aria-details',
  'aria-errormessage',
];

/** A class is a catalogue token (`sw-` and lowercase), never a string of a view. */
export const CLASS_TOKEN_PATTERN = /^sw-[a-z0-9-]+$/u;

/**
 * The roles the catalogue puts on an element, by role, and the elements that may carry each. A
 * `role="button"` on a `p` would make a screen reader say what the page does not do. `log` is not
 * here (a log appends and must not be announced), nor is `progressbar` (`progress` has it), nor
 * `list` and `listitem` (HTML gives them), nor `img`.
 */
export const ROLE_ELEMENTS = {
  alert: ['p', 'div', 'span'],
  status: ['p', 'div', 'span'],
  group: ['div'],
  region: ['div'],
  button: ['button'],
  link: ['a'],
};

export const DIR_VALUES = ['ltr', 'rtl', 'auto'];

/** The input types the 16 components need: text and its `format`s (email, url), number, and the toggles. */
export const INPUT_TYPES = ['text', 'number', 'email', 'url', 'checkbox', 'radio'];
export const BUTTON_TYPES = ['button', 'submit'];

/** `autocomplete` may only switch it off: a view must never ask a browser for a stored credential. */
export const AUTOCOMPLETE_VALUES = ['off'];

export const TARGET_VALUES = ['_blank'];
export const REL_TOKENS = ['noopener', 'noreferrer', 'nofollow'];
export const SCOPE_VALUES = ['col', 'row', 'colgroup', 'rowgroup'];
export const INPUTMODE_VALUES = ['none', 'text', 'decimal', 'numeric', 'search', 'email', 'url'];

/** The attributes that are present or absent: their value is empty or their own name. */
export const BOOLEAN_ATTRIBUTES = [
  'hidden',
  'open',
  'checked',
  'disabled',
  'readonly',
  'required',
  'selected',
  'multiple',
  'novalidate',
];

/** Numbers a browser reads: whole (a length, a span) or decimal (a bound, a step). */
export const WHOLE_NUMBER_PATTERN = /^\d{1,9}$/u;
export const DECIMAL_NUMBER_PATTERN = /^-?\d{1,9}(\.\d{1,9})?$/u;
export const WHOLE_NUMBER_ATTRIBUTES = ['maxlength', 'minlength', 'colspan', 'rowspan'];
export const DECIMAL_NUMBER_ATTRIBUTES = ['min', 'max', 'step'];

/** A language tag: two or three letters and subtags. */
export const LANG_PATTERN = /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/u;
