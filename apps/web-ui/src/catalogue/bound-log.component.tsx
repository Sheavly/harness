import { useLive } from '@sheavly/ui-react/live/live.helper';
import type { ReactCatalogueProps } from '@sheavly/ui-react/react-catalogue/react-catalogue.types';
import type { BoundLog as BoundLogComponent } from '@sheavly/ui-runtime/live/live.types';
import { boundLogLines } from './log-lines.utils.js';
import { LogView } from './log-view.component.js';

/**
 * A `log` bound to a node: it follows the source while it is mounted and draws the lines it has,
 * which are raw text from a node and so go through `sgrToRuns`. What it follows is the runtime's
 * (`useLive`), for the view it is drawn in: the log never opens a node's output itself, and lets
 * the source go when it unmounts.
 */
export function BoundLog(props: ReactCatalogueProps<BoundLogComponent>) {
  const { component, context } = props;
  const snapshot = useLive({
    source: component.source,
    ...(component.tail !== undefined && { tail: component.tail }),
  });
  const { lines, hidden } = boundLogLines({ log: component, snapshot });

  return (
    <LogView
      title={component.title}
      lines={lines}
      hidden={hidden}
      failed={snapshot.status === 'failed'}
      bound
      follow={component.follow === true}
      widthClass={context.widthClass}
    />
  );
}
