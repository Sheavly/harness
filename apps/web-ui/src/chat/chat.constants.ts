/** The words of the conversation page and the list: fixed text, never the server's. */
export const CHAT_TEXT = {
  heading: 'Conversations',
  newConversation: 'New conversation',
  starting: 'Starting…',
  refresh: 'Refresh',
  loading: 'Loading the conversations…',
  loadFailed: 'The conversations could not be loaded.',
  startFailed: 'A conversation could not be started.',
  none: 'There are no conversations yet. Start one.',
  running: 'Running',
  idle: 'Open',
  stored: 'Stored',
  untitled: 'Untitled conversation',
  back: 'All conversations',
  reconnect: 'Reconnect',
  approvalsEnded: 'This conversation has ended: these can no longer be answered.',
  approvalsConnecting: 'Connecting: these cannot be answered until the conversation is read again.',
  approvalsLost:
    'The connection to this conversation was lost, so these may be out of date and cannot be answered here. Reconnect first.',
  hiddenApprovals: 'more are waiting and could not be shown here.',
  skipHidden: 'Skip those not shown',
  close: 'Close conversation',
  confirmClose: 'Close it for good?',
  confirm: 'Yes, close',
  cancel: 'Keep it',
  connecting: 'Connecting…',
  ended: 'This conversation has ended. It is read-only.',
  failed: 'The connection to this conversation was lost. Reload the page to join it again.',
  busy: 'Working',
  prompt: 'Prompt',
  promptHint: 'Message the agent. Enter sends, Shift+Enter adds a line.',
  send: 'Send',
  stop: 'Stop',
  queued: 'waiting behind the running prompt',
  storedHeading: 'Stored conversation',
  storedExplanation:
    'This conversation is stored, not running. It is shown read-only here: its history can only be read once it is running again, and resuming it brings it back from its stored history.',
  resume: 'Resume this conversation',
  resuming: 'Resuming…',
  resumeFailed: 'The conversation could not be resumed.',
  model: 'Model',
  workspace: 'Folder',
  started: 'Started',
  updated: 'Last changed',
  state: 'State',
} as const;

/** The route prefixes: a conversation that is running, and one that is only stored. */
export const ROUTE_PREFIX = { live: '#/c/', stored: '#/s/' } as const;

/** How the list words a stored conversation's state. */
export const STORED_STATE_TEXT = {
  open: 'was open when the server stopped',
  closed: 'closed',
  interrupted: 'interrupted',
} as const;
