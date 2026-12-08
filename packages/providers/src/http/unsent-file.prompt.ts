import type { UnsentReason } from './native-files.types.js';

/** What a file is called where the model reads it: its quoted name, then its media type. */
export function describedFile(file: { mediaType: string; name?: string | undefined }): string {
  return file.name === undefined
    ? file.mediaType
    : `${JSON.stringify(file.name)} (${file.mediaType})`;
}

/**
 * The line that stands in for a file the adapter leaves out of a request, so the model knows it
 * existed and why it cannot see it. A tool that failed returns its error as text only; a file past
 * what the API takes is named instead of making the whole request fail on every turn. `name` was
 * made safe by the loop's presentation and is quoted here.
 * @system-prompt-review
 */
export function renderUnsentFile(params: {
  file: { mediaType: string; name?: string | undefined };
  reason: UnsentReason;
}): string {
  const { file, reason } = params;

  if (reason === 'tool_error') {
    return `[File not shown: ${describedFile(file)}. The tool reported an error, so only its text is given.]`;
  }

  if (reason === 'too_many_pixels') {
    return `[File not shown: ${describedFile(file)}. Its width or height is more pixels than the model's API takes. Resize or crop it, then attach it again.]`;
  }

  return `[File not shown: ${describedFile(file)}. It is too large for the model's API.]`;
}
