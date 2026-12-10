import { visibleWidth } from '@earendil-works/pi-tui';
import { plainTerminalText } from '../render/terminal-text.utils.js';
import { defaultPalette } from '../theme/palette.utils.js';
import type { Palette } from '../theme/theme.types.js';
import { usageParts } from '../usage/usage.utils.js';
import {
  ALLOW_ALL_SHORT,
  STATUS_DROPPED,
  STATUS_LINE_SEPARATOR,
  STATUS_PRIORITY,
} from './status.constants.js';
import { segmentWidth as widthOf, shrinkStatus } from './status-shrink.utils.js';
import type {
  FittedStatus,
  StatusInfo,
  StatusSegment,
  StatusTone,
  StatusViews,
  StatusWork,
} from './tui.types.js';
import { backgroundText, runningToolsText, statusLabel } from './view.utils.js';

const segment = (params: { priority: number; text: string; tone?: StatusTone }): StatusSegment => ({
  priority: params.priority,
  parts: [{ text: params.text, tone: params.tone ?? 'secondary' }],
});

function stateTone(state: StatusInfo['state']): StatusTone {
  if (state === 'ready') return 'success';

  return state === 'ended' ? 'secondary' : 'warning';
}

/** What is going on right now: the state's icon and words, then how long and what runs. */
function activitySegments(params: {
  info: StatusInfo;
  icon: string;
  work: StatusWork | undefined;
}): StatusSegment[] {
  const { info, icon, work } = params;
  const label = statusLabel({
    state: info.state,
    thinking: info.thinking,
    awaitedTasks: info.awaitedTasks,
    queued: info.queued,
  });
  const tone = stateTone(info.state);
  const state: StatusSegment = {
    ...segment({ priority: STATUS_PRIORITY.must, text: `${icon} ${label}`, tone }),
    // On a screen too narrow for the words the icon, in the state's colour, stands for them.
    shorter: [[{ text: icon, tone }]],
  };

  if (info.state !== 'working' || work === undefined) return [state];

  const running = runningToolsText({ tools: info.tools ?? [], at: work.at });

  return [
    state,
    segment({ priority: STATUS_PRIORITY.elapsed, text: `${String(work.elapsedSeconds)}s` }),
    segment({
      priority: STATUS_PRIORITY.stopHint,
      text: `Ctrl+C to ${info.mode === 'read-only' ? 'leave' : 'stop'}`,
    }),
    ...(running ? [segment({ priority: STATUS_PRIORITY.runningTool, text: running })] : []),
  ];
}

/** The permission mode: `allow all` is red and never dropped, since it asks about nothing. */
function modeSegment(mode: StatusInfo['mode']): StatusSegment {
  const allowAll = mode === 'allow_all';

  return {
    priority: allowAll ? STATUS_PRIORITY.must : STATUS_PRIORITY.mode,
    parts: [
      { text: 'mode: ', tone: 'secondary' },
      {
        text: allowAll ? 'allow all' : plainTerminalText(mode),
        tone: allowAll ? 'danger' : 'plain',
      },
    ],
    ...(allowAll && {
      shorter: [
        [{ text: 'allow all', tone: 'danger' }],
        [{ text: ALLOW_ALL_SHORT, tone: 'danger' }],
      ],
    }),
  };
}

/**
 * The status line as items in the order of their priority, which is the order it reads: what the
 * agent is doing (and, while it works and `work` is given, for how long, how to stop it and the
 * step that runs), `allow all`, the model, the context fill, the permission mode when it asks, the
 * cache figure and cost (one segment), the effort, what runs in the background and the branch,
 * then, when `views` is given (already escaped by their maker), the flash of a notification and
 * the status views' segments, which rank below every harness segment. Every
 * text from the model, the backend or a repository is escaped. Nothing here knows the screen's
 * width: `fitStatus` drops what does not fit.
 */
export function statusSegments(params: {
  info: StatusInfo;
  icon: string;
  work?: StatusWork | undefined;
  views?: StatusViews | undefined;
}): StatusSegment[] {
  const { info, icon, work, views } = params;
  const background = backgroundText({
    tasks: info.tasks,
    agents: info.agents ?? 0,
    services: info.services ?? 0,
  });
  const usage = usageParts({ context: info.context, usage: info.usage });
  const spend = [usage.cache, usage.cost]
    .filter((part) => part !== undefined)
    .join(STATUS_LINE_SEPARATOR);
  const allowAll = info.mode === 'allow_all';

  return [
    ...activitySegments({ info, icon, work }),
    ...(allowAll ? [modeSegment(info.mode)] : []),
    segment({ priority: STATUS_PRIORITY.model, text: plainTerminalText(info.model) }),
    segment({ priority: STATUS_PRIORITY.context, text: usage.context }),
    ...(allowAll ? [] : [modeSegment(info.mode)]),
    ...(spend === '' ? [] : [segment({ priority: STATUS_PRIORITY.cost, text: spend })]),
    ...(info.modelEffort
      ? [segment({ priority: STATUS_PRIORITY.effort, text: plainTerminalText(info.modelEffort) })]
      : []),
    ...(background === ''
      ? []
      : [segment({ priority: STATUS_PRIORITY.background, text: background })]),
    ...(info.workingBranch
      ? [
          segment({
            priority: STATUS_PRIORITY.branch,
            text: `⎇ ${plainTerminalText(info.workingBranch)}`,
          }),
        ]
      : []),
    ...(views?.flash ?? []),
    ...(views?.status ?? []),
  ];
}

/**
 * The line under the conversation as one string, for a screen that draws text (the classic one):
 * what it is doing, the model, effort, branch, permission mode, tasks and usage, in the colours of
 * `palette`. Given `columns` it drops whole low-priority segments to fit (`fitStatus`).
 */
export function statusText(params: {
  info: StatusInfo;
  palette?: Palette;
  columns?: number | undefined;
  /** The segments of the status views and the flash, after the harness's own (`statusSegments`). */
  views?: StatusViews | undefined;
}): string {
  const { info, palette = defaultPalette, columns, views } = params;
  const { text, status } = palette.paint;
  const painters: Record<StatusTone, (part: string) => string> = {
    success: status.success,
    warning: status.warning,
    secondary: text.secondary,
    danger: status.error,
    plain: (part) => part,
  };
  const all = statusSegments({ info, icon: '●', views });
  const { segments, marker } =
    columns === undefined ? { segments: all, marker: '' } : fitStatus({ segments: all, columns });
  const line = segments
    .map(({ parts }) => parts.map(({ text: part, tone }) => painters[tone](part)).join(''))
    .join(text.secondary(STATUS_LINE_SEPARATOR));

  return marker === '' ? line : `${line}${text.secondary(marker)}`;
}

/**
 * The segments that fit `columns`, in reading order, and the `marker` that ends the line: empty
 * when all fit, else ` …` (just `…` at the narrowest). The line and its marker never exceed
 * `columns`. `segments` come in priority order and a whole one is kept or left out, never cut
 * through a word; the first that does not fit ends the line, so a lower segment never shows while
 * a higher one is missing. Only the `must` segments stay past that point while they fit; when they
 * do not they shrink (`shrinkStatus`), the permission mode last. The segments of views (the flash
 * and the status views, last) never change what the harness's own do: those are fitted as they
 * would be without views, so the line is the same, marker included, wherever no view shows. A
 * view segment gets what is left, whole or cut to it with `…` (its owner never cut), and its
 * absence never adds a marker.
 */
export function fitStatus(params: { segments: StatusSegment[]; columns: number }): FittedStatus {
  const { segments, columns } = params;
  const isView = (item: StatusSegment) => item.priority >= STATUS_PRIORITY.flash;
  const own = segments.filter((item) => !isView(item));
  const views = segments.filter(isView);
  const fitted = fitOwnStatus({ segments: own, columns });
  const untouched =
    fitted.marker === '' &&
    fitted.segments.length === own.length &&
    fitted.segments.every((item, at) => item === own[at]);

  if (views.length === 0 || !untouched) return fitted;

  return addViewSegments({ own, views, columns });
}

/**
 * `own` and the `views` in order: each whole when it fits what the line has left, else its `cut`
 * to that room (the owner stays whole, or the segment is not shown). The first that is not shown
 * ends them, and the line gets no marker for it: a view is not something the harness left out.
 */
function addViewSegments(params: {
  own: StatusSegment[];
  views: StatusSegment[];
  columns: number;
}): FittedStatus {
  const { own, views, columns } = params;
  const separator = visibleWidth(STATUS_LINE_SEPARATOR);
  const kept: StatusSegment[] = [];
  let total = own.reduce((sum, item) => sum + widthOf(item) + separator, -separator);

  for (const item of views) {
    const room = columns - total - separator;
    const shown = widthOf(item) <= room ? item : cutSegment({ item, room });

    if (shown === undefined) break;

    kept.push(shown);
    total += separator + widthOf(shown);
  }

  return { segments: [...own, ...kept], marker: '' };
}

/** `item` made for `room` cells, or none when it has no way to or too little would stay. */
function cutSegment(params: { item: StatusSegment; room: number }): StatusSegment | undefined {
  const { item, room } = params;
  const text = room > 0 ? item.cut?.(room) : undefined;

  if (text === undefined || visibleWidth(text) > room) return undefined;

  return { ...item, parts: [{ text, tone: 'secondary' }] };
}

/** The harness's own segments that fit `columns`, as `fitStatus` explains. */
function fitOwnStatus(params: { segments: StatusSegment[]; columns: number }): FittedStatus {
  const { segments, columns } = params;
  const separator = visibleWidth(STATUS_LINE_SEPARATOR);
  const widthFor = (count: number, total: number) => total + separator * Math.max(0, count - 1);
  const everything = segments.reduce((sum, item) => sum + widthOf(item), 0);

  if (widthFor(segments.length, everything) <= columns) return { segments, marker: '' };

  // Room for the marker: a space and the ellipsis.
  const room = columns - visibleWidth(` ${STATUS_DROPPED}`);
  const isMust = (item: StatusSegment) => item.priority === STATUS_PRIORITY.must;
  const kept = new Set(segments.filter(isMust));
  let total = [...kept].reduce((sum, item) => sum + widthOf(item), 0);

  for (const item of segments) {
    if (isMust(item)) continue;

    if (widthFor(kept.size + 1, total + widthOf(item)) > room) break;

    kept.add(item);
    total += widthOf(item);
  }

  const line = segments.filter((item) => kept.has(item));

  if (widthFor(line.length, total) > room) return shrinkStatus({ must: line, columns });

  return { segments: line, marker: ` ${STATUS_DROPPED}` };
}
