import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import type { ReactCatalogueProps } from '@sheavly/ui-react/react-catalogue/react-catalogue.types';
import { InlineRuns } from './inline-runs.component.js';

/**
 * The `kv` component: a description list of labels and values. A value is inline text, or a text,
 * progress or link the runtime draws. On a narrow surface the stylesheet puts each label above its
 * value, and elsewhere beside it; the markup is the same.
 */
export function Kv(props: ReactCatalogueProps<ViewComponentOf<'kv'>>) {
  const { component, context } = props;

  return (
    <dl className="sw-kv" data-width={context.widthClass}>
      {component.items.map((item, index) => (
        // The items are the view's own, in a fixed order, and have no id.
        <div className="sw-kv-item" key={index}>
          <dt>
            <InlineRuns inline={item.label} />
          </dt>
          <dd>
            {typeof item.value === 'string' || Array.isArray(item.value) ? (
              <InlineRuns inline={item.value} />
            ) : (
              context.render(item.value)
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
