import { createHash, timingSafeEqual } from 'node:crypto';
import {
  CODE_BYTES,
  CODE_TTL_MS,
  MAX_SESSIONS,
  SESSION_ABSOLUTE_MS,
  SESSION_KEY_BYTES,
  SESSION_IDLE_MS,
} from './session.constants.js';
import type { SessionStoreOptions } from './session.types.js';

type IssuedCode = { hash: Buffer; expiresAt: number };

type SessionRecord = { hash: Buffer; startedAt: number; lastSeenAt: number };

function sha256(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

/**
 * The launch code and the sessions it opens, in memory. Only hashes are kept, so nothing that
 * reads this object can replay a code or a session key. Everything is synchronous: two exchanges
 * of one code are two events on one thread, so exactly one finds the code unused.
 */
export class SessionStore {
  readonly #options: SessionStoreOptions;
  #code: IssuedCode | undefined;
  #sessions: SessionRecord[] = [];

  constructor(options: SessionStoreOptions) {
    this.#options = options;
  }

  /** Issues the one-time code (256 random bits, base64url) and drops any earlier one. */
  issueCode(): string {
    const code = this.#options.randomBytes(CODE_BYTES).toString('base64url');

    this.#code = { hash: sha256(code), expiresAt: this.#options.now() + CODE_TTL_MS };

    return code;
  }

  /**
   * Trades the code for a session key, once. A wrong code of any shape gets nothing and leaves the
   * real one alone (a guess must not burn the link); the right code is spent whether or not it has
   * expired, so no second use ever works.
   */
  exchange(params: { code: string }): string | undefined {
    const { code } = params;
    const issued = this.#code;

    if (issued === undefined) return undefined;

    if (!timingSafeEqual(issued.hash, sha256(code))) return undefined;

    this.#code = undefined;

    if (this.#options.now() >= issued.expiresAt) return undefined;

    return this.#startSession();
  }

  /** Whether the key belongs to a live session; a live one counts as seen now. */
  authenticate(params: { sessionKey: string }): boolean {
    const record = this.#find(params.sessionKey);

    if (record === undefined) return false;

    const now = this.#options.now();

    if (this.#isExpired({ record, now })) {
      this.#remove(record);

      return false;
    }

    record.lastSeenAt = now;

    return true;
  }

  /** Ends the session of this key, if there is one. */
  end(params: { sessionKey: string }): void {
    const record = this.#find(params.sessionKey);

    if (record !== undefined) this.#remove(record);
  }

  /** Ends every session past its idle or absolute limit and returns how many ended. */
  sweepExpired(): number {
    const now = this.#options.now();
    const expired = this.#sessions.filter((record) => this.#isExpired({ record, now }));

    for (const record of expired) this.#remove(record);

    return expired.length;
  }

  /** Forgets the code and every session, as the gateway does when it shuts down. */
  clear(): void {
    this.#code = undefined;
    this.#sessions = [];
  }

  /** How many sessions are held, expired ones not yet swept included. */
  get size(): number {
    return this.#sessions.length;
  }

  #startSession(): string {
    const key = this.#options.randomBytes(SESSION_KEY_BYTES).toString('base64url');
    const now = this.#options.now();

    if (this.#sessions.length >= MAX_SESSIONS) this.#sessions.shift();

    this.#sessions.push({ hash: sha256(key), startedAt: now, lastSeenAt: now });

    return key;
  }

  /**
   * Compares the key's hash with every session's in constant time and never stops early, so how
   * long a lookup takes says nothing about which session matched or how close a guess came.
   */
  #find(sessionKey: string): SessionRecord | undefined {
    const hash = sha256(sessionKey);
    let found: SessionRecord | undefined;

    for (const record of this.#sessions) {
      if (timingSafeEqual(record.hash, hash)) found = record;
    }

    return found;
  }

  #isExpired(params: { record: SessionRecord; now: number }): boolean {
    const { record, now } = params;

    return (
      now - record.lastSeenAt >= SESSION_IDLE_MS || now - record.startedAt >= SESSION_ABSOLUTE_MS
    );
  }

  #remove(record: SessionRecord): void {
    this.#sessions = this.#sessions.filter((held) => held !== record);
  }
}
