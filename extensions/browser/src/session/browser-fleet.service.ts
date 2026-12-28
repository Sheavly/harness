import type { ToolContext } from '@sheavly/core/tool/tool.types';
import { PageActionError } from '../driver/driver.errors.js';
import type { AgentSessionId, BrowserFleetOptions } from './browser-fleet.types.js';
import type { BrowserSessions } from './browser-sessions.service.js';
import { BrowserSlots } from './browser-slots.service.js';

/**
 * The browsers of one conversation, one for each agent session that calls a browser tool: its own
 * process, profile, page, tickets and console, so agents never see or move each other's page.
 * A browser is made on the first call of its session and ended with it (`endSession`), and all of
 * them end with `dispose`. What stays shared is the gate (answers, lists) and the settings.
 */
export class BrowserFleet {
  private readonly browsers = new Map<AgentSessionId, BrowserSessions>();
  private readonly ended = new Set<AgentSessionId>();
  private readonly slots: BrowserSlots;
  private stopped = false;

  constructor(private readonly options: BrowserFleetOptions) {
    this.slots = new BrowserSlots(options.max);
  }

  /**
   * The browser of the session making a call. It does not start one: that is the first `act`.
   * Throws `PageActionError` (`page-closed`) for a session that ended and after `dispose`.
   */
  of(session: ToolContext['session']): BrowserSessions {
    const id = session?.id ?? this.options.main;

    if (this.stopped || this.ended.has(id)) {
      throw new PageActionError('page-closed');
    }

    const known = this.browsers.get(id);

    if (known) {
      return known;
    }

    const made = this.options.create({
      session: id,
      takeSlot: () => this.slots.take({ main: id === this.options.main }),
    });

    this.browsers.set(id, made);

    return made;
  }

  /** Ends the browser of a session that ended or was released, and refuses any new one for it. */
  async endSession(id: AgentSessionId): Promise<void> {
    this.ended.add(id);

    const browser = this.browsers.get(id);

    this.browsers.delete(id);
    await browser?.dispose();
  }

  /** Ends every browser, for good, when the extension is deactivated. */
  async dispose(): Promise<void> {
    this.stopped = true;

    const all = [...this.browsers.values()];

    this.browsers.clear();
    await Promise.all(all.map((browser) => browser.dispose()));
  }
}
