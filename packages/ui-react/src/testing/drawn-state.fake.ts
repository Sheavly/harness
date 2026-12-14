import type { ActionState } from '@sheavly/ui-runtime/action/action.types';

/** A string as the text of a RegExp that matches only it. */
function literal(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * What a component of the interactive catalogue draws for what its action is doing: `pending`, the
 * fixed message of an error and the fixed message of each field, each tagged with the component's
 * id and the message as JSON, so the text a mount reads back says which component shows what. A
 * component that is idle draws nothing.
 */
export function drawnStateOf(params: { id: string; state: ActionState }): string | null {
  const { id, state } = params;
  const parts = [
    state.status === 'pending' ? `⟦${id} pending⟧` : '',
    state.error === undefined ? '' : `⟦${id} error ${JSON.stringify(state.error)}⟧`,
    Object.keys(state.fieldErrors).length === 0
      ? ''
      : `⟦${id} fields ${JSON.stringify(state.fieldErrors)}⟧`,
  ].filter((part) => part !== '');

  return parts.length === 0 ? null : parts.join(' ');
}

/** The strings of an object that has nothing else in it, or nothing when it is no such object. */
function stringsOf(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null) return {};

  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

/**
 * What the text of a mount shows of one component's error and fields: read back from what
 * `drawnStateOf` drew, not from the hook's handle, so a component that takes the hooks and does not
 * draw what they say shows nothing here.
 */
export function shownStateOf(params: { id: string; text: string }): {
  error?: string;
  fieldErrors: Record<string, string>;
} {
  const { id, text } = params;
  const error = new RegExp(`⟦${literal(id)} error ("(?:[^"\\\\]|\\\\.)*")⟧`).exec(text)?.[1];
  const fields = new RegExp(`⟦${literal(id)} fields (\\{.*?\\})⟧`).exec(text)?.[1];
  const message: unknown = error === undefined ? undefined : JSON.parse(error);

  return {
    ...(typeof message === 'string' && { error: message }),
    fieldErrors: fields === undefined ? {} : stringsOf(JSON.parse(fields)),
  };
}
