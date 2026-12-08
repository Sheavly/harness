import { describe, expect, it } from 'vitest';
import { AGENT_MARK } from '../../markdown/markdown.constants.js';
import { drawnSession, ownerSessionItems } from '../../tui/testing/session-rows.fake.js';
import { hearAll, recordingChat } from '../testing/chat-session.fake.js';

describe('the plain log and the plain line chat are not the screen’s', () => {
  const chat = recordingChat();

  hearAll({ session: chat.session, items: ownerSessionItems() });

  const output = chat.output();

  it('has no marker for the agent’s words and no indentation of the harness’s lines', () => {
    expect(output).not.toContain(AGENT_MARK);
    expect(output).toContain('\n＋ agents-md added context (5301 chars)\n');
    expect(output).toContain('\n⏺ Read overview doc\n    ✓ read docs/overview.md');
    expect(output).toContain(
      "The sleep sub-agent is still running, so I'm waiting for its report.",
    );
    // The log's sub-agent rows have always sat two columns in, by depth; no other row does.
    expect(output).not.toMatch(/^ {2}[⏺＋]/m);
  });

  it('keeps every row of the sub-agent, as it always drew them', () => {
    expect(output).toContain('◆ sub-agent "Sleep 10 seconds" [worker] started · depth 2');
    expect(output).toContain(
      '\n⏺ Sub-agent that sleeps 10 seconds\n    ↻ running in background as t1\n',
    );
    expect(output).toContain('◆ sub-agent "Sleep 10 seconds" [worker] completed\n');
    expect(output).toContain(
      '\n✓ t1 completed · exit 0 · 11.5s · $ sub-agent: Sleep 10 seconds\n  ⎿ done\n',
    );
    expect(output).not.toContain('running as');
  });

  it('is the screen’s only where the screen draws it', () => {
    const screen = drawnSession({ columns: 80, items: ownerSessionItems() }).plain.join('\n');

    expect(screen).toContain(AGENT_MARK);
    expect(screen).not.toContain('running in background');
  });
});
