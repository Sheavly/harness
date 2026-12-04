import type { ProgramStatus, Terminal } from '@earendil-works/pi-tui';
import type { SubscribeFrame } from '@sheavly/protocol/subscription/subscription.types';
import type { ChatItem } from '../transcript/transcript.types.js';
import type { nodeFeed, nodeFeeds } from './channels-feed.fake.js';
import type { treeFeed } from './tree-feed.fake.js';

/** Test-only: a row of a conversation's history: the entry as the wire has it, and what a live chat is told of it. */
export type HistoryRow = {
  /** The stamp that says when it was decided: rows are in this order. */
  order: number;
  channel: 'tree' | 'main';
  /** The entry's number in its channel, which its cursor says. */
  n: number;
  frame: SubscribeFrame;
  items: ChatItem[];
};

/** Test-only: what a scripted backend is made of, which a test tells things to as the prompt runs. */
export type BackendWorld = {
  tree: ReturnType<typeof treeFeed>;
  nodes: ReturnType<typeof nodeFeeds>;
  /** The main agent's channel, opened. */
  main: ReturnType<typeof nodeFeed>;
  /** Tells that the main agent's run for the prompt starts. */
  start: (text: string) => void;
  /** Tells that the run ended, as `reason` says (`completed` unless given). */
  finish: (reason?: 'completed' | 'interrupted' | 'failed') => void;
  /** Tells that the run failed: its `run_failed`, then its `done`. */
  fail: (error: string) => void;
};

/** Test-only: a terminal that is not one; see `fakeTerminal`. */
export type FakeTerminal = Terminal & {
  /** Types `data` at the program, as the terminal would pass a key or a paste. */
  type(data: string): void;
  /** Every program status it was told, in order. */
  readonly statuses: ProgramStatus[];
  /** Whether the program left it stopped. */
  readonly stopped: boolean;
  /** How many times the program stopped it. */
  readonly stops: number;
};
