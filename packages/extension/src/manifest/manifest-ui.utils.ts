import { echoable, outsideNamespace, repeats } from './manifest-names.utils.js';
import type { Problem } from './manifest.types.js';

/** What the `ui` checks read of a parsed manifest. */
type UiFields = {
  name: string;
  ui: { views: string[]; surfaces: string[]; streams: string[]; proposed: string[] };
  emits: { events: string[]; entries: string[] };
  attachmentTypes: string[];
  attachmentFitters: string[];
  workKinds: string[];
};

/**
 * A view kind that is also a name the extension declares for something else: an event kind, an
 * entry type, an attachment type or a work kind. A kind names one thing, so a UI that overrides
 * by kind is never unsure which.
 */
function collisionProblems(fields: UiFields): Problem[] {
  const others: { field: string; names: readonly string[] }[] = [
    { field: 'emits.events', names: fields.emits.events },
    { field: 'emits.entries', names: fields.emits.entries },
    { field: 'attachmentTypes', names: fields.attachmentTypes },
    { field: 'attachmentFitters', names: fields.attachmentFitters },
    { field: 'workKinds', names: fields.workKinds },
  ];

  return fields.ui.views.flatMap((kind, index) =>
    others
      .filter(({ names }) => names.includes(kind))
      .map(({ field }) => ({
        path: ['ui', 'views', index],
        message: `"${echoable(kind)}" is also declared in ${field}: a view kind names only a view`,
      })),
  );
}

/** A view needs a surface to go on: declaring kinds and no surface means nothing could be put. */
function surfaceProblems(fields: UiFields): Problem[] {
  const { views, surfaces } = fields.ui;

  return views.length > 0 && surfaces.length === 0
    ? [
        {
          path: ['ui', 'surfaces'],
          message: 'ui.views declares view kinds but ui.surfaces is empty: no view could be put',
        },
      ]
    : [];
}

/**
 * The `ui` section's cross-field rules: view kinds and streams inside the extension's own
 * namespace, nothing listed twice, no kind that is another declared name, and a surface for the
 * views declared.
 */
export function uiProblems(fields: UiFields): Problem[] {
  const { name, ui } = fields;

  return [
    ...outsideNamespace({ path: ['ui', 'views'], list: ui.views, extension: name }),
    ...outsideNamespace({ path: ['ui', 'streams'], list: ui.streams, extension: name }),
    ...repeats({ path: ['ui', 'views'], list: ui.views }),
    ...repeats({ path: ['ui', 'surfaces'], list: ui.surfaces }),
    ...repeats({ path: ['ui', 'streams'], list: ui.streams }),
    ...repeats({ path: ['ui', 'proposed'], list: ui.proposed }),
    ...collisionProblems(fields),
    ...surfaceProblems(fields),
  ];
}
