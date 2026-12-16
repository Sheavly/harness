import type { ReactNode } from 'react';
import { linkTargetText } from '@sheavly/protocol/view/view-text-inline.utils';
import { safeText } from '@sheavly/protocol/view/view-text-safe.utils';
import type { ViewRun } from '@sheavly/protocol/view/view.types';
import { SCREEN_READER_CLASS } from './catalogue.constants.js';
import type { InlineRunsProps } from './catalogue.types.js';
import { toneOf, toneWord } from './tone.utils.js';

/**
 * One run: its text, made safe, with the marks it has, in the tone it names. A run that points
 * somewhere shows its destination beside the text, since the destination is always shown.
 */
function Run(props: { run: ViewRun }) {
  const { run } = props;
  let content: ReactNode = safeText(run.text);

  if (run.code) content = <code>{content}</code>;

  if (run.em) content = <em>{content}</em>;

  if (run.strong) content = <strong>{content}</strong>;

  if (run.href) {
    content = (
      <>
        {content} {`<${linkTargetText(run.href)}>`}
      </>
    );
  }

  if (run.tone === undefined) {
    return <>{content}</>;
  }

  const tone = toneOf(run.tone);
  const word = toneWord(tone);

  return (
    <span data-tone={tone}>
      {word !== undefined && <span className={SCREEN_READER_CLASS}>{word}: </span>}
      {content}
    </span>
  );
}

/**
 * Inline text: a plain string, or runs with their own style, which is the only place text is
 * styled. Every word is a React text node, made safe by the protocol's own `safeText`, so nothing
 * a view holds is read as markup and no escape or bidi character survives.
 */
export function InlineRuns(props: InlineRunsProps) {
  const { inline } = props;

  if (typeof inline === 'string') return <>{safeText(inline)}</>;

  return (
    <>
      {inline.map((run, index) => (
        // A run has no id and the list never reorders: its place is its identity.
        <Run key={index} run={run} />
      ))}
    </>
  );
}
