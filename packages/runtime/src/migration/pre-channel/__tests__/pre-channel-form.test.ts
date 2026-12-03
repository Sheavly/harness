import { describe, expect, it } from 'vitest';
import { loopBody } from '../../../testing/loop-events.fake.js';
import {
  childInfo,
  doneBody,
  endedAs,
  mainId,
  mainInfo,
  OldStream,
} from '../../../testing/pre-channel-stream.fake.js';
import { SessionForm } from '../pre-channel-form.service.js';
import { RunTracker } from '../pre-channel-runs.service.js';

/** What each entry of `stream` adds to a session's channel: `segment:steps`, or `-` for nothing. */
function rulings(stream: OldStream): string[] {
  const form = new SessionForm();

  return stream.entries.map((entry) => {
    const ruling = form.hearAndAdvance(entry);

    if (!ruling) return '-';

    const closed = ruling.closed === undefined ? '' : `/closes ${String(ruling.closed)}`;

    return `${String(ruling.segment)}${ruling.started ? '*' : ''}:${ruling.steps.join('+')}${closed}`;
  });
}

describe('a session’s entries as the channel of the earlier form', () => {
  it('opens with the first snapshot, adds an update for a change and an event for each event', () => {
    const stream = new OldStream()
      .appendUpdate({ type: 'session_started', session: mainInfo() })
      .appendEvent({ session: mainId(), body: loopBody.text('a') })
      .appendUpdate({ type: 'session_status', session: mainInfo({ status: 'reading' }) })
      .appendUpdate({ type: 'session_status', session: mainInfo({ status: 'reading' }) });

    expect(rulings(stream)).toEqual(['0*:', '0:event', '0:update', '0:']);
  });

  it('holds the end of a session for the run’s done that follows it', () => {
    const stream = new OldStream()
      .appendUpdate({ type: 'session_started', session: childInfo() })
      .appendUpdate({ type: 'session_ended', session: childInfo(endedAs('completed')) })
      .appendEvent({ session: childInfo().id, body: doneBody(childInfo()) })
      .appendUpdate({ type: 'session_released', session: childInfo(endedAs('completed')) });

    expect(rulings(stream)).toEqual(['0*:', '0:', '0:event+close', '-']);
  });

  it('begins a new life for an entry of a session that ended, and closes the one before', () => {
    const stream = new OldStream()
      .appendUpdate({ type: 'session_started', session: mainInfo() })
      .appendUpdate({ type: 'session_ended', session: mainInfo(endedAs('completed')) })
      .appendEvent({ session: mainId(), body: loopBody.text('again') });

    expect(rulings(stream)).toEqual(['0*:', '0:', '1*:event/closes 0']);
  });

  it('says nothing of the conversation’s own events, which are the tree’s', () => {
    const stream = new OldStream()
      .appendUpdate({ type: 'session_started', session: mainInfo() })
      .appendEvent({ session: mainId(), body: { type: 'storage_failed', error: 'disk' } });

    expect(rulings(stream)).toEqual(['0*:', '0:']);
  });
});

describe('the runs of a main agent', () => {
  it('begins one with the first event after a done, and goes on from the prompt when the message is the same', () => {
    const tracker = new RunTracker();
    const stream = new OldStream()
      .appendEvent({ session: mainId(), body: loopBody.text('a') })
      .appendEvent({ session: mainId(), body: loopBody.turnEnd() })
      .appendEvent({ session: mainId(), body: doneBody(mainInfo()) })
      .appendEvent({ session: mainId(), body: loopBody.text('b') })
      .appendEvent({ session: mainId(), body: doneBody(mainInfo()) });

    expect(stream.entries.map((entry) => tracker.hearAndCount(entry))).toEqual([
      0,
      undefined,
      undefined,
      1,
      undefined,
    ]);
    expect(tracker.records.map((run) => [run.cause, run.since])).toEqual([
      ['prompt', undefined],
      ['prompt', 1_020],
    ]);
  });
});
