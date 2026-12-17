import {
  BYTE_UNITS,
  BYTES_PER_UNIT,
  MAX_TIME_MILLISECONDS,
  SECONDS_PER_MINUTE,
  SECONDS_PER_HOUR,
} from './catalogue.constants.js';
import type { CellFormatParams } from './catalogue.types.js';

/** A size as `2 KB`: the largest unit (1024 to a step) that keeps it at one or more, to one decimal when it is small. */
function bytesText(params: { value: number; locale: string | undefined }): string {
  const { value, locale } = params;
  let size = value;
  let unit = 0;

  while (size >= BYTES_PER_UNIT && unit < BYTE_UNITS.length - 1) {
    size /= BYTES_PER_UNIT;
    unit += 1;
  }

  const digits = size < 10 && unit > 0 ? 1 : 0;
  const shown = new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(size);

  return `${shown} ${BYTE_UNITS[unit]}`;
}

/** A length of time given in milliseconds: `250 ms`, `1.5 s`, `2 m 5 s`, `1 h 2 m`. */
function durationText(params: { value: number; locale: string | undefined }): string {
  const { value, locale } = params;

  if (value < 1000) return `${new Intl.NumberFormat(locale).format(Math.round(value))} ms`;

  const seconds = value / 1000;

  if (seconds < SECONDS_PER_MINUTE) {
    const shown = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(seconds);

    return `${shown} s`;
  }

  const whole = Math.round(seconds);
  const hours = Math.floor(whole / SECONDS_PER_HOUR);
  const minutes = Math.floor((whole % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
  const rest = whole % SECONDS_PER_MINUTE;

  if (hours > 0) return `${hours} h ${minutes} m`;

  return `${minutes} m ${rest} s`;
}

/** A moment given as milliseconds since 1970, in the reader's own locale and zone; the number as it is when no date has it. */
function timeText(params: {
  value: number;
  locale: string | undefined;
  timeZone: string | undefined;
}) {
  const { value, locale, timeZone } = params;

  if (Math.abs(value) > MAX_TIME_MILLISECONDS) return String(value);

  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'medium',
    ...(timeZone !== undefined && { timeZone }),
  }).format(value);
}

/**
 * What a cell shows for its value in the format of its column, with `Intl` and the reader's
 * locale: `number` grouped digits, `percent` a fraction of one (0.25 is 25%), `bytes` in
 * steps of 1024, `duration` from milliseconds, `time` from milliseconds since 1970 (the wire's
 * own time). A value a format cannot read (a text for a number, a number below zero for a size, a
 * format that is not one of the six) is shown as it is, as text: a format never hides a value.
 */
export function formatCell(params: CellFormatParams): string {
  const { value, format, locale, timeZone } = params;

  if (typeof value !== 'number' || !Number.isFinite(value)) return String(value);

  switch (format) {
    case 'number':
      return new Intl.NumberFormat(locale).format(value);
    case 'percent':
      return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(
        value,
      );
    // Below zero, or past what a number holds exactly, there is no size or time worth a unit: the number as it is.
    case 'bytes':
      return value < 0 || value > Number.MAX_SAFE_INTEGER
        ? String(value)
        : bytesText({ value, locale });
    case 'duration':
      return value < 0 || value > Number.MAX_SAFE_INTEGER
        ? String(value)
        : durationText({ value, locale });
    case 'time':
      return timeText({ value, locale, timeZone });
    default:
      return String(value);
  }
}
