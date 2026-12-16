// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installResizeObserver } from '../resize.fake.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the ResizeObserver stand-in', () => {
  it('has no ResizeObserver in jsdom until it is installed, and none again once restored', () => {
    expect('ResizeObserver' in globalThis).toBe(false);

    const standIn = installResizeObserver();

    expect('ResizeObserver' in globalThis).toBe(true);
    standIn.restore();
    expect('ResizeObserver' in globalThis).toBe(false);
  });

  it("tells the observers of an element its width, and only that element's", () => {
    const standIn = installResizeObserver();
    const seen: number[] = [];
    const watched = document.createElement('div');
    const other = document.createElement('div');
    const observer = new ResizeObserver((entries) => {
      seen.push(...entries.map((entry) => entry.contentRect.width));
    });

    observer.observe(watched);
    standIn.resize({ element: other, width: 1 });
    standIn.resize({ element: watched, width: 400 });
    standIn.resize({ element: watched, width: 1200 });

    expect(seen).toEqual([400, 1200]);
  });

  it('stops telling an observer that unobserved or disconnected', () => {
    const standIn = installResizeObserver();
    const seen: number[] = [];
    const element = document.createElement('div');
    const observer = new ResizeObserver((entries) => {
      seen.push(...entries.map((entry) => entry.contentRect.width));
    });

    observer.observe(element);
    observer.unobserve(element);
    standIn.resize({ element, width: 10 });
    observer.observe(element);
    observer.disconnect();
    standIn.resize({ element, width: 20 });

    expect(seen).toEqual([]);
  });
});
