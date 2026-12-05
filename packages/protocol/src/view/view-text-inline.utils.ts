import { NEWLINE_PATTERN, TEXT_INDENT } from './view-text.constants.js';
import { safeLabel, safeText } from './view-text-safe.utils.js';
import type { ViewInline, ViewLinkTarget, ViewRun, ViewTextRef } from './view.types.js';

/**
 * Where a link points, as text: the URL itself, or `attachment:<id>`, `node:<id>`, `view:<key>`.
 * The real destination is always printed, whatever the label says.
 */
export function linkTargetText(target: ViewLinkTarget): string {
  if ('url' in target) return safeLabel(target.url);

  if ('attachment' in target) return safeLabel(`attachment:${target.attachment}`);

  if ('node' in target) return safeLabel(`node:${target.node}`);

  return safeLabel(`view:${target.view}`);
}

/**
 * One run as Markdown-compatible text: strong `**x**`, emphasis `*x*`, code in backticks, and
 * `x <destination>` for a link. Tone is not part of the text: it never carries meaning alone.
 */
function runText(run: ViewRun): string {
  let text = safeText(run.text);

  if (run.code) text = `\`${text}\``;

  if (run.em) text = `*${text}*`;

  if (run.strong) text = `**${text}**`;

  return run.href ? `${text} <${linkTargetText(run.href)}>` : text;
}

/** Inline text as plain text, made safe (`safeText`): runs joined, markers as `runText` says. */
export function inlineText(inline: ViewInline): string {
  return typeof inline === 'string' ? safeText(inline) : inline.map(runText).join('');
}

/** Inline text on ONE line, for a label, a title or a caption: its line breaks become spaces. */
export function inlineLabel(inline: ViewInline): string {
  return inlineText(inline).replace(NEWLINE_PATTERN, ' ');
}

/** The lines of a block of text. An empty text has no lines. */
export function linesOf(text: string): string[] {
  return text === '' ? [] : text.split('\n');
}

/**
 * The lines of an author's block of text that nothing indents afterwards: every line after the
 * first is indented one level, so a line the author writes can never start at the column where
 * `viewText` writes its own structure (`Confirm: ...`, a button line, a table rule). The first
 * line is the author's own: it starts where the component does.
 */
export function blockLines(inline: ViewInline): string[] {
  const [first = '', ...rest] = linesOf(inlineText(inline));

  return first === '' && rest.length === 0 ? [] : [first, ...indentLines(rest)];
}

/** Every line of `lines` indented one level; an empty line stays empty. */
export function indentLines(lines: readonly string[]): string[] {
  return lines.map((line) => (line === '' ? line : `${TEXT_INDENT}${line}`));
}

/** A text kept inline or as an attachment, for the places that cannot load one. */
export function textRefText(ref: ViewTextRef): string {
  return typeof ref === 'string'
    ? safeText(ref)
    : safeLabel(`[text in attachment:${ref.attachment}]`);
}
