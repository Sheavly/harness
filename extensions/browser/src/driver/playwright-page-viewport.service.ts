import type { CDPSession, Page } from 'playwright-core';
import type { DeviceSpec } from './browser-driver.types.js';
import { MAX_TOUCH_POINTS } from './driver.constants.js';
import { PageActionError } from './driver.errors.js';

/**
 * What the page area the agent set is made like, kept for the pages that take the place of the one
 * it was set on (a visit to a more private address makes a new one). None until the agent sets one:
 * a page then has the browser's own size, which with a window is the window's. A plain size is the
 * library's; touch, a phone or a sharper screen are the browser's own emulation, which lasts as
 * long as the session that set it, so the session is kept for the page and let go with it.
 */
export class PageViewport {
  private device: DeviceSpec | null = null;
  private session: CDPSession | null = null;

  /** Sets the page area of `page`, and keeps it for the pages that follow. */
  async set(params: { page: Page; device: DeviceSpec }): Promise<void> {
    const { page, device } = params;

    await this.letGo();
    await page.setViewportSize({ width: device.width, height: device.height });

    if (device.touch || device.mobile || device.deviceScaleFactor !== 1) {
      const session = await page.context().newCDPSession(page);

      this.session = session;
      await session.send('Emulation.setDeviceMetricsOverride', {
        width: device.width,
        height: device.height,
        deviceScaleFactor: device.deviceScaleFactor,
        mobile: device.mobile,
      });
      await session.send('Emulation.setTouchEmulationEnabled', {
        enabled: device.touch,
        maxTouchPoints: MAX_TOUCH_POINTS,
      });
    }

    this.device = device;
  }

  /** Gives a new page what the agent set, when it set one; a page that cannot be given it is closed. */
  async applyTo(fresh: Page): Promise<void> {
    const { device } = this;

    await this.letGo();

    if (device === null) {
      return;
    }

    try {
      await this.set({ page: fresh, device });
    } catch (caughtError) {
      await Promise.resolve(fresh.close({ runBeforeUnload: false })).catch(
        (caughtError_: unknown) => caughtError_,
      );

      throw caughtError;
    }
  }

  /** The channel that fingers go through; `touch-off` when the agent has not turned touch on. */
  touchSession(): CDPSession {
    if (this.session === null || this.device?.touch !== true) {
      throw new PageActionError('touch-off');
    }

    return this.session;
  }

  private async letGo(): Promise<void> {
    const { session } = this;

    this.session = null;
    await session?.detach().catch((caughtError: unknown) => caughtError);
  }
}
