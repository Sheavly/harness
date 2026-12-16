import { STATUS_TEXT } from './shell.constants.js';
import type { ServerStatusTextProps } from './shell.types.js';

/**
 * Says what the page knows of the server. Every word is a React text node: nothing the server
 * sent is read as markup, and the two versions are the contract's own semver strings.
 */
export function ServerStatusText(props: ServerStatusTextProps) {
  const { status } = props;

  switch (status.kind) {
    case 'loading':
      return <p>{STATUS_TEXT.loading}</p>;
    case 'ready':
      return (
        <p>
          {STATUS_TEXT.serverVersion} {status.serverVersion} ({STATUS_TEXT.protocolVersion}{' '}
          {status.protocolVersion})
        </p>
      );
    case 'link-used':
      return <p role="alert">{STATUS_TEXT.linkUsed}</p>;
    case 'no-session':
      return <p role="alert">{STATUS_TEXT.noSession}</p>;
    case 'unreachable':
      return <p role="alert">{STATUS_TEXT.unreachable}</p>;
  }
}
