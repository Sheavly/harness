import { memo } from 'react';
import { ViewFrame } from '@sheavly/ui-react/surface/view-frame.helper';
import type { ResolvedView } from '@sheavly/ui-runtime/runtime/runtime.types';
import { rowKindOf } from './row-kind.utils.js';

/**
 * One view of the transcript in its frame. The runtime hands the same object for a view until that
 * view changes, so a row is drawn again only for its own change: a reply that grows by a token
 * redraws its row and no other of the hundreds above it.
 */
export const TranscriptRow = memo(function TranscriptRow(props: { view: ResolvedView }) {
  const { view } = props;

  return (
    <div className="sw-row" data-row={rowKindOf(view)}>
      <ViewFrame view={view} />
    </div>
  );
});
