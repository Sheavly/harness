import { NodeError } from '@sheavly/runtime/errors/nodes.errors';
import { SessionError } from '@sheavly/runtime/errors/sessions.errors';

/**
 * Runs `work`, which closes idle sub-agents from a microtask after an idle, and drops a refusal of
 * the registry (a session gone or a node refused while the callback waited). Such a throw would be
 * an uncaught exception that ends the server, for a cap that is only a courtesy: the check is made
 * again at the next idle or start. Anything else is a bug and still surfaces. The timer of the
 * `IdleSweeper` does not use it: it drops every error, since a sweep must never end the server.
 */
export function ignoringRegistryRefusals(work: () => void): void {
  try {
    work();
  } catch (caughtError) {
    if (!(caughtError instanceof SessionError || caughtError instanceof NodeError)) {
      throw caughtError;
    }
  }
}
