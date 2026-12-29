import { useEffect } from 'react';

/**
 * Gives the keyboard back when the user is no longer looking at the view: the window loses focus
 * (another window or tab, a dialog of the browser), the tab is hidden, or the page is going away.
 * A capture the user cannot see must not go on: what they type elsewhere would still be sent.
 * Active only while `captured`. Leaving the component itself is the stage's blur, and an unmount
 * ends the session.
 */
export function useReleaseWhenAway(params: { captured: boolean; release: () => void }): void {
  const { captured, release } = params;

  useEffect(() => {
    if (!captured) return undefined;

    const leave = () => {
      release();
    };
    const hide = () => {
      if (document.visibilityState === 'hidden') release();
    };

    window.addEventListener('blur', leave);
    window.addEventListener('pagehide', leave);
    document.addEventListener('visibilitychange', hide);

    return () => {
      window.removeEventListener('blur', leave);
      window.removeEventListener('pagehide', leave);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [captured, release]);
}
