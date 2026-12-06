import {
  CONFIRM_PREFIX,
  DEFAULT_CANCEL_LABEL,
  DEFAULT_SECTION_LEVEL,
  PROGRESS_BAR_WIDTH,
} from './view-text.constants.js';
import { isCoreComponentType } from './view-bounds.utils.js';
import { resolveCore } from './view-fallback.utils.js';
import { buttonText, choiceLines, formLines } from './view-text-form.utils.js';
import {
  blockLines,
  indentLines,
  inlineLabel,
  inlineText,
  linesOf,
  linkTargetText,
  textRefText,
} from './view-text-inline.utils.js';
import { safeLabel, safeText } from './view-text-safe.utils.js';
import { tableText } from './view-text-table.utils.js';
import type { ViewComponent, ViewComponentOf } from './view.types.js';

/** How far a progress is, 0 to 1, or undefined when it is indeterminate. */
function fractionOf(progress: ViewComponentOf<'progress'>): number | undefined {
  const { value } = progress;

  if (value === undefined) return undefined;

  if (typeof value === 'number') return value;

  return value.total === 0 ? 0 : value.done / value.total;
}

/**
 * `[####----] 50% label (running)`: eight cells, filled by rounding down, and the percent
 * rounded down too, so nothing reads as done before it is. Indeterminate is `[????????]` with no
 * percent. The small addition absorbs binary floating point (0.29 is 29%).
 */
function progressLine(progress: ViewComponentOf<'progress'>): string {
  const fraction = fractionOf(progress);
  const settled = fraction === undefined ? undefined : fraction + 1e-9;
  const filled = settled === undefined ? 0 : Math.floor(settled * PROGRESS_BAR_WIDTH);
  const bar =
    settled === undefined
      ? '?'.repeat(PROGRESS_BAR_WIDTH)
      : '#'.repeat(filled) + '-'.repeat(PROGRESS_BAR_WIDTH - filled);
  const percent = settled === undefined ? [] : [`${Math.floor(settled * 100)}%`];
  const label = progress.label === undefined ? [] : [inlineLabel(progress.label)];

  return [`[${bar}]`, ...percent, ...label, `(${progress.state})`].join(' ');
}

/**
 * A fenced code block: the fence is longer than any run of backticks inside the (sanitised) code.
 * Code lines are not indented: the fence is what holds them.
 */
function codeLines(code: ViewComponentOf<'code'>): string[] {
  const title = code.title === undefined ? [] : [inlineLabel(code.title)];

  if (typeof code.text !== 'string') return [...title, textRefText(code.text)];

  const text = safeText(code.text);
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(Math.max(3, longest + 1));

  return [...title, `${fence}${safeLabel(code.language ?? '')}`, ...text.split('\n'), fence];
}

function linkLine(link: ViewComponentOf<'link'>): string {
  const destination = `<${linkTargetText(link.to)}>`;

  return link.label === undefined || link.label === ''
    ? destination
    : `${safeLabel(link.label)} ${destination}`;
}

function logLines(log: ViewComponentOf<'log'>): string[] {
  const title = log.title === undefined ? [] : [inlineLabel(log.title)];

  if (log.source) return [...title, `(live log: ${safeLabel(log.source.node)})`];

  return [...title, ...(log.lines ?? []).map((line) => inlineLabel(line.text))];
}

function listLines(params: {
  list: ViewComponentOf<'list'>;
  render: (c: ViewComponent) => string[];
}) {
  const { list, render } = params;

  return list.items.flatMap((item, index) => {
    const marker = list.ordered ? `${index + 1}. ` : '- ';
    const [first = '', ...rest] = render(item);
    const padding = ' '.repeat(marker.length);

    return [
      `${marker}${first}`.trimEnd(),
      ...rest.map((line) => (line === '' ? line : padding + line)),
    ];
  });
}

function kvLines(params: { kv: ViewComponentOf<'kv'>; render: (c: ViewComponent) => string[] }) {
  const { kv, render } = params;

  return kv.items.flatMap((item) => {
    const value =
      typeof item.value === 'string' || Array.isArray(item.value)
        ? linesOf(inlineText(item.value))
        : render(item.value);
    const [first = '', ...rest] = value;

    return [`${inlineLabel(item.label)}: ${first}`.trimEnd(), ...indentLines(rest)];
  });
}

function sectionLines(params: {
  section: ViewComponentOf<'section'>;
  render: (c: ViewComponent) => string[];
}) {
  const { section, render } = params;
  const heading = `${'#'.repeat(section.level ?? DEFAULT_SECTION_LEVEL)} ${inlineLabel(section.title)}`;
  const actions = (section.actions ?? []).map((button) => buttonText(button.label));
  const body = [
    ...(actions.length > 0 ? [actions.join('  ')] : []),
    ...section.children.flatMap(render),
  ];

  return [heading, ...indentLines(body)];
}

function confirmLines(params: {
  confirm: ViewComponentOf<'confirm'>;
  render: (c: ViewComponent) => string[];
}) {
  const { confirm, render } = params;
  const buttons = [confirm.confirmLabel, confirm.cancelLabel ?? DEFAULT_CANCEL_LABEL]
    .map(buttonText)
    .join('  ');

  return [
    `${CONFIRM_PREFIX}${inlineLabel(confirm.title)}`,
    ...blockLines(confirm.message),
    ...indentLines(render(confirm.child)),
    buttons,
  ];
}

/** The lines of a component, without the `alt` rule. One case per core component. */
function linesOfComponent(component: ViewComponent): string[] {
  switch (component.type) {
    case 'stack':
      return component.children.flatMap(componentLines);
    case 'section':
      return sectionLines({ section: component, render: componentLines });
    case 'divider':
      return ['---'];
    case 'text':
      return blockLines(component.content);
    case 'code':
      return codeLines(component);
    case 'list':
      return listLines({ list: component, render: componentLines });
    case 'table':
      return tableText({ table: component, render: viewText });
    case 'kv':
      return kvLines({ kv: component, render: componentLines });
    case 'progress':
      return [progressLine(component)];
    case 'link':
      return [linkLine(component)];
    case 'image':
      return [`[image: ${safeLabel(component.alt)}]`];
    case 'log':
      return logLines(component);
    case 'button':
      return [buttonText(component.label)];
    case 'form':
      return formLines(component);
    case 'choice':
      return choiceLines(component);
    case 'confirm':
      return confirmLines({ confirm: component, render: componentLines });
  }
}

/**
 * The lines of a component. A component with an `alt` (an image's is its content, so it is
 * not an override) renders as that text alone, children included: `alt` overrides the canonical text.
 */
function componentLines(component: ViewComponent): string[] {
  // A tree read from the wire may hold a node of a type this version does not know (see
  // `ViewComponent`): its text is that of what `resolveCore` stands in for it, never its children.
  if (!isCoreComponentType(component.type)) return componentLines(resolveCore(component));

  if (component.alt !== undefined && component.type !== 'image') return blockLines(component.alt);

  return linesOfComponent(component);
}

/**
 * The canonical plain-text (Markdown-compatible) rendering of a validated core component tree:
 * pure, deterministic, and the same in every runtime (the rules are in docs/view.md, the
 * expected strings in the tests). It is defined on core components; a node of an unknown type that a
 * tree read from the wire holds is rendered as what `resolveCore` stands in for it. Lines are joined with `\n`, with no trailing newline.
 */
export function viewText(component: ViewComponent): string {
  return componentLines(component).join('\n');
}
