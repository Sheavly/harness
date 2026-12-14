// First, and kept first: it takes the launch code out of the address before any other module has
// run, so a module that throws while it loads cannot leave the code in the URL and the history.
import './launch-capture.helper.js';
// Second, and kept second: it configures zod before the client's schemas are built.
import './zod-jitless.helper.js';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { RootElementMissingError } from '../errors/shell.errors.js';
import { App } from './app.component.js';
import { takeLaunchCode } from './launch-capture.helper.js';
import { loadServerStatus } from './load-server-status.helper.js';

const root = document.getElementById('root');

if (root === null) throw new RootElementMissingError('The page has no root element');

// Started before the first render and once: a render that happens twice cannot trade the code
// twice, and React's strict mode, which would, is not used. The entry has no JSX, so it stays a
// `.ts` file and can be read by any tool that reads the workspace's source.
const status = loadServerStatus({
  env: {
    location: window.location,
    takeLaunchCode,
    fetch: globalThis.fetch.bind(globalThis),
  },
});

createRoot(root).render(createElement(App, { loadStatus: () => status }));
