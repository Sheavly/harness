import { safeText } from '@sheavly/protocol/view/view-text-safe.utils';

/**
 * What an action says when it failed or was refused, as an alert a screen reader announces when it
 * appears. The words are the runtime's own fixed messages, never the server's, and nothing is drawn
 * while there is none, so the alert is always the first `role="alert"` of its component.
 */
export function ActionError(props: { error: string | undefined }) {
  const { error } = props;

  if (error === undefined) return null;

  return (
    <p className="sw-error" role="alert" data-tone="danger">
      {safeText(error)}
    </p>
  );
}
