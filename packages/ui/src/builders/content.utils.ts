import type {
  AuthoredCode,
  AuthoredImage,
  AuthoredKv,
  AuthoredLink,
  AuthoredLog,
  AuthoredMarkdown,
  AuthoredProgress,
  AuthoredText,
} from '../authoring/authoring.types.js';
import type {
  CodeProps,
  ImageProps,
  KvProps,
  LinkProps,
  LogProps,
  MarkdownProps,
  ProgressProps,
  TextProps,
} from './builders.types.js';

/**
 * Prose in CommonMark + GFM (tables, strikethrough). Authoring only: the host expands it into core
 * components when the view is written (`normaliseView`), so no UI ever parses markdown. Takes the
 * source alone (`ui.markdown('# Title')`) or the props with it (`ui.markdown({ id, source })`).
 */
export function markdown(input: string | MarkdownProps): AuthoredMarkdown {
  return typeof input === 'string'
    ? { type: 'markdown', source: input }
    : { ...input, type: 'markdown' };
}

export function text(props: TextProps): AuthoredText {
  return { ...props, type: 'text' };
}

export function code(props: CodeProps): AuthoredCode {
  return { ...props, type: 'code' };
}

export function kv(props: KvProps): AuthoredKv {
  return { ...props, type: 'kv' };
}

export function progress(props: ProgressProps): AuthoredProgress {
  return { ...props, type: 'progress' };
}

export function link(props: LinkProps): AuthoredLink {
  return { ...props, type: 'link' };
}

export function image(props: ImageProps): AuthoredImage {
  return { ...props, type: 'image' };
}

/**
 * A log of raw `lines` (text that may hold terminal escapes; `normaliseView` makes them runs, in
 * the `ansi` mode, `strip` when absent) or of a bound `source`.
 */
export function log(props: LogProps): AuthoredLog {
  return { ...props, type: 'log' };
}
