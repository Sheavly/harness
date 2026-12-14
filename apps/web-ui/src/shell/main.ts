import { createElement } from 'react';
import { createRoot } from 'react-dom/client';

const root = document.getElementById('root');

// No JSX, so this stays a `.ts` file: a tool that imports every `.tsx` file of the workspace under
// plain Node must not run the page.
if (root !== null) {
  createRoot(root).render(createElement('p', null, 'Sheavly'));
}
