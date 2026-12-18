import type { ReactNode } from 'react';
import type { ComponentId, ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { useAction } from '@sheavly/ui-react/action/action.helper';
import { useLocal } from '@sheavly/ui-react/local/local.helper';
import type { ReactCatalogueProps } from '@sheavly/ui-react/react-catalogue/react-catalogue.types';
import type { RenderContext } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import { TableGrid } from './table-grid.component.js';

/**
 * A table that can act, which is one with an id: sorting and paging are sent under it. A column
 * the view lets sort is sorted here, in the runtime's local state, unless the view sorts through an
 * action of its own (`sortAction`), which is then sent with the column. Paging is always sent.
 */
function ActiveTable(props: {
  id: ComponentId;
  component: ViewComponentOf<'table'>;
  context: RenderContext<ReactNode>;
}) {
  const { id, component, context } = props;
  const { state, dispatch } = useAction({ id });
  const { local, sortBy } = useLocal({ id });
  const sortsHere = component.paging?.sortAction === undefined;
  const sort = local.kind === 'table' && local.sort !== undefined ? local.sort : component.sort;

  return (
    <TableGrid
      component={component}
      context={context}
      sort={sort}
      controls={{
        pending: state.status === 'pending',
        error: state.error,
        onSort: (key) => {
          if (sortsHere) {
            sortBy(key);

            return;
          }

          void dispatch({ sortBy: key });
        },
        onPage: (direction) => {
          void dispatch({ page: direction });
        },
      }}
    />
  );
}

/**
 * The `table` component: the grid, with sorting and paging when the table has an id to send them
 * under, and drawn inert (sorted as the view says, nothing to press) when it has none. The
 * runtime has already taken out the columns of the lowest priority on a narrow surface.
 */
export function Table(props: ReactCatalogueProps<ViewComponentOf<'table'>>) {
  const { component, context } = props;

  if (component.id === undefined) {
    return (
      <TableGrid
        component={component}
        context={context}
        sort={component.sort}
        controls={undefined}
      />
    );
  }

  return <ActiveTable id={component.id} component={component} context={context} />;
}
