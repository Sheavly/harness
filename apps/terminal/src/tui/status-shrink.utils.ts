import { truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';
import { stripVTControlCharacters } from 'node:util';
import { STATUS_DROPPED, STATUS_LINE_SEPARATOR } from './status.constants.js';
import type { FittedStatus, StatusSegment } from './tui.types.js';

/** The columns one segment takes. */
export function segmentWidth(item: StatusSegment): number {
  return item.parts.reduce((sum, { text }) => sum + visibleWidth(text), 0);
}

/** The columns the segments take with the separators between them. */
function joinedWidth(segments: readonly StatusSegment[]): number {
  const total = segments.reduce((sum, item) => sum + segmentWidth(item), 0);

  return total + visibleWidth(STATUS_LINE_SEPARATOR) * Math.max(0, segments.length - 1);
}

const isDanger = (item: StatusSegment) => item.parts.some(({ tone }) => tone === 'danger');

/**
 * The `must` segments (in reading order) made to fit `columns` with the marker after them, for a
 * screen too narrow for them whole. In this order: the other segments shrink to their `shorter`
 * forms (the state word to its icon); then the safest segment (the red one, else the first) does,
 * each of its forms tried with the others and then alone; last, the safest segment's shortest form
 * is cut with `…` to what is left. The line returned always fits, and the safety signal is the last
 * thing to go.
 */
export function shrinkStatus(params: { must: StatusSegment[]; columns: number }): FittedStatus {
  const { must, columns } = params;
  const room = columns - visibleWidth(` ${STATUS_DROPPED}`);
  const safest = must.find(isDanger) ?? must[0];

  if (columns < 1 || safest === undefined) return { segments: [], marker: '' };

  let line = must;

  for (const [index, item] of must.entries()) {
    if (item === safest) continue;

    for (const parts of item.shorter ?? []) {
      line = line.map((other, at) => (at === index ? { ...other, parts } : other));
      if (joinedWidth(line) <= room) return { segments: line, marker: ` ${STATUS_DROPPED}` };
    }
  }

  for (const parts of safest.shorter ?? []) {
    const shortened = { ...safest, parts };
    const withOthers = line.map((other) => (other === safest ? shortened : other));

    for (const candidate of [withOthers, [shortened]]) {
      if (joinedWidth(candidate) <= room) {
        return { segments: candidate, marker: ` ${STATUS_DROPPED}` };
      }
    }
  }

  return cutToFit({ safest, columns });
}

/** What is left when no form fits: the safest segment's shortest form cut so the `…` after it fits. */
function cutToFit(params: { safest: StatusSegment; columns: number }): FittedStatus {
  const { safest, columns } = params;
  const parts = safest.shorter?.at(-1) ?? safest.parts;
  const text = parts.map((part) => part.text).join('');
  const tone = parts.at(-1)?.tone ?? 'secondary';

  // The red segment whole without the marker beats a cut one with it: the safety signal wins.
  if (isDanger(safest) && visibleWidth(text) <= columns) {
    return { segments: [{ priority: safest.priority, parts }], marker: '' };
  }

  // The cut adds a style reset after the text; the line is coloured by its own parts, so drop it.
  const cut = stripVTControlCharacters(truncateToWidth(text, columns - 1, ''));

  if (cut === '') return { segments: [], marker: STATUS_DROPPED };

  return {
    segments: [{ priority: safest.priority, parts: [{ text: cut, tone }] }],
    marker: STATUS_DROPPED,
  };
}
