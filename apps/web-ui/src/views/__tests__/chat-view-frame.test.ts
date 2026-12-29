// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { attributionOf } from '@sheavly/ui-runtime/attribution/attribution.utils';
import { ChatViewFrame } from '../chat-view-frame.component.js';

afterEach(cleanup);

/** A frame as the provider draws it for a view `by` this owner, with the title it holds. */
function frame(params: { by: 'harness' | { extension: string }; title?: string }) {
  const { by, title } = params;
  const owner =
    by === 'harness' ? ({ by: 'harness' } as const) : { by: 'extension' as const, ...by };

  render(
    createElement(ChatViewFrame, {
      attribution: attributionOf({ owner, ...(title !== undefined && { title }) }),
      children: createElement('p', null, 'the body'),
    }),
  );
}

describe('the frame names an extension’s view, and says nothing of the harness’s own', () => {
  it('draws no header for a harness view with no title: a reply is not headed ⬡ harness', () => {
    frame({ by: 'harness' });

    expect(document.querySelector('.sw-view-header')).toBeNull();
    expect(document.body.textContent).not.toContain('⬡');
    expect(screen.getByText('the body')).toBeTruthy();
  });

  it('draws only the title of a harness view, as the user’s own is headed You', () => {
    frame({ by: 'harness', title: 'You' });

    expect(document.querySelector('.sw-view-header')?.textContent).toBe('You');
    expect(document.body.textContent).not.toContain('harness');
  });

  it('keeps the owner mark on an extension’s view, with or without a title', () => {
    frame({ by: { extension: 'notes' }, title: 'Board' });

    expect(document.querySelector('.sw-view-header')?.textContent).toBe('⬡ notes — Board');
    expect(screen.getByRole('group', { name: 'notes' }).getAttribute('data-owner-kind')).toBe(
      'extension',
    );

    cleanup();
    frame({ by: { extension: 'notes' } });

    expect(document.querySelector('.sw-view-header')?.textContent).toBe('⬡ notes');
  });

  it('keeps the mark of an extension that is named harness, so it never passes for the harness', () => {
    frame({ by: { extension: 'harness' }, title: 'Fake approval' });

    expect(document.querySelector('.sw-view-header')?.textContent).toBe(
      '⬡ extension harness — Fake approval',
    );
    expect(document.querySelector('.sw-view')?.getAttribute('data-owner-kind')).toBe('extension');
  });
});
