import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import type { ReactCatalogueProps } from '@sheavly/ui-react/react-catalogue/react-catalogue.types';
import { BoundLog } from './bound-log.component.js';
import { inlineLogLines, newestLines } from './log-lines.utils.js';
import { LogView } from './log-view.component.js';

/** The `log` component: the lines it holds, or the lines of the node it is bound to. */
export function Log(props: ReactCatalogueProps<ViewComponentOf<'log'>>) {
  const { component, context } = props;
  const { source } = component;

  if (source) {
    return <BoundLog {...props} component={{ ...component, source }} />;
  }

  const { lines, hidden } = newestLines(inlineLogLines(component));

  return (
    <LogView
      title={component.title}
      lines={lines}
      hidden={hidden}
      failed={false}
      bound={false}
      follow={component.follow === true}
      widthClass={context.widthClass}
    />
  );
}
