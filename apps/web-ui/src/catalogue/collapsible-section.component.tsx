import { useLocal } from '@sheavly/ui-react/local/local.helper';
import type { CollapsibleSectionProps } from './catalogue.types.js';
import { SectionShell } from './section-shell.component.js';

/**
 * A section that folds, as the ARIA disclosure pattern: the heading holds one button that says
 * whether the body is open (`aria-expanded`) and which body it controls (`aria-controls`), and
 * Enter or Space on it folds or opens. Native `<details>` is not used: its toggle by keyboard is
 * not something the tests of this page can drive. Whether it is open is the runtime's own local
 * state, so it survives a patch of the view, and the view's `collapsible` says how it starts.
 */
export function CollapsibleSection(props: CollapsibleSectionProps) {
  const { id, startsOpen, bodyToken, title, shell } = props;
  const { local, setOpen } = useLocal({ id });
  const open = local.kind === 'section' ? local.open : startsOpen;
  const button = (
    <button
      type="button"
      className="sw-disclosure"
      aria-expanded={open}
      aria-controls={bodyToken}
      onClick={() => {
        setOpen(!open);
      }}
    >
      {title}
    </button>
  );

  return <SectionShell {...shell} heading={button} body={{ token: bodyToken, open }} />;
}
