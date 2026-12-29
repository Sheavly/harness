import { useEffect, useState } from 'react';
import { ServerStatusText } from './server-status-text.component.js';
import { STATUS_TEXT } from './shell.constants.js';
import type { AppProps, ServerStatus } from './shell.types.js';

/** The page: a heading and what the server said, once it has said it. */
export function App(props: AppProps) {
  const { loadStatus, renderReady } = props;
  const [status, setStatus] = useState<ServerStatus>({ kind: 'loading' });

  useEffect(() => {
    let shown = true;

    void loadStatus().then((loaded) => {
      if (shown) setStatus(loaded);
    });

    return () => {
      shown = false;
    };
  }, [loadStatus]);

  return (
    <main className="sw-app">
      <h1>{STATUS_TEXT.heading}</h1>
      <ServerStatusText status={status} />
      {status.kind === 'ready' && renderReady && <div className="sw-app-body">{renderReady()}</div>}
    </main>
  );
}
