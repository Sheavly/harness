import path from 'node:path';
import { completeSkillMention } from '@sheavly/coding/skills/skills.utils';
import { CHAT_COMMANDS, EXIT_COMMANDS, GONE_TERMINAL_CODES } from './chat.constants.js';
import type { ConversationId, ModelChoice } from '@sheavly/protocol/server/server.types';
import type { ModelId } from '@sheavly/protocol/model/model.types';
import type { SkillInfo } from '@sheavly/protocol/skill/skill.types';
import type { EntryEvent } from '@sheavly/protocol/event/event.types';
import type { ChatItem } from '../transcript/transcript.types.js';
import type { ChatInput, PendingWork, RunState } from './chat.types.js';

/** The commands that take no argument, and what each is: one with an argument is a usage message. */
const NO_ARGUMENT_COMMANDS: ReadonlyMap<string, 'help' | 'stop' | 'close' | 'earlier'> = new Map([
  ['/help', 'help'],
  ['/stop', 'stop'],
  ['/close', 'close'],
  ['/earlier', 'earlier'],
]);

/**
 * The originating message of a main run that failed, for the user to look up in the
 * conversation's `log.jsonl`; undefined for any other event or a failure without one.
 */
export function failedRunMessage(item: Extract<ChatItem, { type: 'event' }>): string | undefined {
  return item.event.type === 'run_failed' ? item.messageId : undefined;
}

/** The `run_state` a main agent's event carries, or undefined for any other event. */
export function runStateOf(event: EntryEvent): RunState | undefined {
  if (event.type !== 'run_state') return undefined;

  return { state: event.state, groupedTasks: event.groupedTasks };
}

/** Whether `caughtError` is writing to a terminal that is gone, as after a hangup. */
export function isGoneTerminal(caughtError: unknown): boolean {
  return (
    caughtError instanceof Error &&
    'code' in caughtError &&
    typeof caughtError.code === 'string' &&
    GONE_TERMINAL_CODES.includes(caughtError.code)
  );
}

/**
 * What the terminal says when it detaches from a conversation it did not start. When a run goes
 * or lines wait, the line says so, as nobody is attached to watch them, and how to stop or end
 * it; otherwise it only says how to come back. Always one line.
 */
export function detachedLine(params: { id: ConversationId; pending: PendingWork }): string {
  const { id, pending } = params;
  const going = [
    ...(pending.running ? ['a run is still going'] : []),
    ...(pending.queued > 0
      ? [pending.queued === 1 ? '1 line is queued' : `${pending.queued} lines are queued`]
      : []),
  ];

  if (going.length === 0) {
    return `→ detached from conversation ${id} (resume with --resume ${id}, end it with /close)\n`;
  }

  const stop = pending.running ? '/stop stops it, ' : '';

  return `→ detached from conversation ${id}; ${going.join(' and ')}. ${stop}/close ends the conversation, resume with --resume ${id}\n`;
}

/**
 * Reads one line of chat input: the chat's own commands, or a message to send. A message can
 * mention skills (`/<name>`) anywhere in it; `skillRequest` runs them.
 */
export function parseChatInput(line: string): ChatInput {
  const text = line.trim();

  if (text === '') return { kind: 'empty' };
  if (EXIT_COMMANDS.includes(text)) return { kind: 'exit' };

  const [command, ...rest] = text.split(/\s+/);
  const plain = command === undefined ? undefined : NO_ARGUMENT_COMMANDS.get(command);

  if (plain) {
    return rest.length === 0
      ? { kind: plain }
      : { kind: 'usage', message: `${command} takes no arguments.` };
  }

  const attachment = parseAttachmentCommand({ command, rest, text });

  if (attachment) return attachment;

  if ((command === '/model' || command === '/effort') && rest.length > 1) {
    return { kind: 'usage', message: `${command} takes at most one name.` };
  }

  if (command === '/model') return { kind: 'model', name: rest[0] };
  if (command === '/effort') return { kind: 'effort', name: rest[0] };

  return parseTargetCommand({ command, rest }) ?? { kind: 'prompt', text };
}

/**
 * The commands that name what to show: `/changes`, `/errors` and `/output` take the rest of the
 * line, `/views` one panel (a number or a key, which has no spaces). Undefined for any other.
 */
function parseTargetCommand(params: {
  command: string | undefined;
  rest: string[];
}): ChatInput | undefined {
  const { command, rest } = params;

  if (command === '/views') {
    return rest.length > 1
      ? { kind: 'usage', message: '/views takes at most one panel: a number or a key.' }
      : { kind: 'views', target: rest[0] };
  }

  if (command === '/changes') return { kind: 'changes', target: rest.join(' ') || undefined };
  if (command === '/errors') return { kind: 'errors', target: rest.join(' ') || undefined };
  if (command === '/output') return { kind: 'output', target: rest.join(' ') || undefined };

  return undefined;
}

/**
 * The attachment commands: `/attach` and its paths (separated by spaces, a path with spaces in
 * single or double quotes; none is a usage message, since there is nothing to stage),
 * `/attachments`, `/paste` (the clipboard) and `/detach [name]`. Undefined for any other command.
 */
function parseAttachmentCommand(params: {
  command: string | undefined;
  rest: string[];
  text: string;
}): ChatInput | undefined {
  const { command, rest, text } = params;

  if (command === '/attachments') {
    return rest.length === 0
      ? { kind: 'attachments' }
      : { kind: 'usage', message: '/attachments takes no arguments.' };
  }

  if (command === '/paste') {
    return rest.length === 0
      ? { kind: 'paste' }
      : {
          kind: 'usage',
          message: '/paste takes no arguments: it stages what is on the clipboard.',
        };
  }

  if (command === '/detach') {
    return rest.length > 1
      ? { kind: 'usage', message: '/detach takes at most one name.' }
      : { kind: 'detach', name: rest[0] };
  }

  if (command !== '/attach') return undefined;

  const paths = [...text.slice('/attach'.length).matchAll(/"([^"]+)"|'([^']+)'|(\S+)/g)].map(
    (match) => match[1] ?? match[2] ?? match[3] ?? '',
  );

  if (paths.length === 0) {
    return { kind: 'usage', message: '/attach needs a file: /attach <path> [more paths].' };
  }

  return { kind: 'attach', paths };
}

/** A typed `~` or `~/…` as under `home`; `~user` and a `~` anywhere else are left as typed. */
export function expandHome(params: { typed: string; home: string }): string {
  const { typed, home } = params;

  if (typed === '~') return home;

  return typed.startsWith('~/') ? path.join(home, typed.slice(2)) : typed;
}

/**
 * The command a message that ran no skill starts with, when no skill has that name (`/nope do
 * this`): a typo is reported, not sent. A mention later in the text is sent as it is.
 */
export function unknownCommand(params: { text: string; unknown: string[] }): string | undefined {
  const { text, unknown } = params;

  return unknown.find((name) => new RegExp(`^/${name}(\\s|$)`).test(text));
}

/** What `/model` prints: each model of the profile, the active one marked, with the id to switch by. */
export function listModels(params: {
  choices: ModelChoice[];
  active: ModelId | undefined;
}): string {
  const { choices, active } = params;

  return choices
    .map(
      ({ id, name, adapter, model }) =>
        `${id === active ? '●' : '○'} ${name}: ${adapter} / ${model} (${id})`,
    )
    .join('\n');
}

/**
 * Which model the user means by what they typed after `/model`: an id picks that model, and a
 * label picks the model it names. Only the id is the model; a label is a way to find it, so a
 * label two models share picks none (`ambiguous`, with those models) and the user is asked for
 * the id. The reply carries the id the switch is sent with.
 */
export function pickModel(params: {
  choices: ModelChoice[];
  typed: string;
}):
  | { kind: 'found'; choice: ModelChoice }
  | { kind: 'ambiguous'; choices: ModelChoice[] }
  | { kind: 'none' } {
  const { choices, typed } = params;
  const byId = choices.find((choice) => choice.id === typed);

  if (byId) return { kind: 'found', choice: byId };

  const [first, ...others] = choices.filter((choice) => choice.name === typed);

  if (first && others.length === 0) return { kind: 'found', choice: first };
  if (first) return { kind: 'ambiguous', choices: [first, ...others] };

  return { kind: 'none' };
}

/**
 * Tab completion for the chat line (readline's `[completions, replaced]`): the `/<partial>` just
 * before the cursor completes to the skills that fit, and, at the start of the line, to the chat's
 * own commands too. `before` is the line up to the cursor. Nothing to offer is `[[], before]`.
 */
export function completeChatLine(params: {
  before: string;
  skills: SkillInfo[];
}): [string[], string] {
  const { before, skills } = params;
  const completion = completeSkillMention({ text: before, cursor: before.length, skills });

  if (!completion) return [[], before];

  const typed = before.slice(completion.start);
  const commands = completion.start === 0 ? CHAT_COMMANDS.filter((c) => c.startsWith(typed)) : [];

  return [[...commands, ...completion.matches.map(({ name }) => `/${name}`)], typed];
}
