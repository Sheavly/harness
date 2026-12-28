import { BrowserLimitError } from '../driver/driver.errors.js';

/**
 * The places for browsers of one conversation. A browser takes one before it starts and gives it
 * back once it is gone (process ended, profile removed), so a browser that is still closing still
 * counts. Nothing waits for a place: past the limit `take` throws. One place is kept for the main
 * agent, so sub-agents together hold at most `max - 1` and can never leave it without a browser.
 */
export class BrowserSlots {
  private taken = 0;
  private takenBySubAgents = 0;

  constructor(private readonly max: number) {}

  /**
   * Takes a place or throws `BrowserLimitError`; the function it returns gives it back, once. Each
   * agent session holds at most one, so the main agent's place is always there when it asks.
   */
  take(params: { main: boolean }): () => void {
    const { main } = params;

    if (this.taken >= this.max || (!main && this.takenBySubAgents >= this.max - 1)) {
      throw new BrowserLimitError({ max: this.max, reserved: !main });
    }

    this.taken += 1;
    this.takenBySubAgents += main ? 0 : 1;

    let given = false;

    return () => {
      if (given) {
        return;
      }

      given = true;
      this.taken -= 1;
      this.takenBySubAgents -= main ? 0 : 1;
    };
  }
}
