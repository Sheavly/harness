import { Component, useEffect, useState, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { inAct, mountElement, mountExpectingErrors } from '../react-render.fake.js';

/** What a component under test calls to log, as React and libraries do. */
function logTo(params: { method: 'error' | 'warn'; message: string; rest?: unknown[] }): void {
  Reflect.apply(Reflect.get(console, params.method), console, [
    params.message,
    ...(params.rest ?? []),
  ]);
}

/** Whether the console's method is a spy: a failed mount must give the console back. */
function isSpied(method: 'error' | 'warn'): boolean {
  return vi.isMockFunction(Reflect.get(console, method));
}

/** The fake is what makes every other test of this package fail on a React warning, so it is tested. */
describe('mountElement', () => {
  it('mounts a clean tree: the renderer’s own deprecation notice alone is not a failure', () => {
    const renderer = mountElement(<div>fine</div>);

    expect(renderer.toJSON()).toMatchObject({ type: 'div' });
  });

  it('fails a component that logs an error while it renders', () => {
    function Noisy() {
      logTo({ method: 'error', message: 'some other warning' });

      return null;
    }

    expect(() => mountElement(<Noisy />)).toThrow(/some other warning/);
  });

  it('fails a component that logs a warning while it renders', () => {
    function Noisy() {
      logTo({ method: 'warn', message: 'a careful warning' });

      return null;
    }

    expect(() => mountElement(<Noisy />)).toThrow(/a careful warning/);
  });

  it('fails a list of children with no keys: React’s duplicate-key warning', () => {
    function Unkeyed() {
      return [<span>a</span>, <span>b</span>];
    }

    expect(() => mountElement(<Unkeyed />)).toThrow(/key/);
  });

  it('fails a message logged from an effect, which React runs when act ends', () => {
    function Effect() {
      useEffect(() => {
        logTo({ method: 'error', message: 'logged from an effect' });
      }, []);

      return null;
    }

    expect(() => mountElement(<Effect />)).toThrow(/logged from an effect/);
  });

  it('fails a real warning that merely begins with the deprecation notice', () => {
    function Lookalike() {
      logTo({
        method: 'error',
        message:
          'react-test-renderer is deprecated. See https://react.dev/warnings/react-test-renderer and a real warning',
      });

      return null;
    }

    expect(() => mountElement(<Lookalike />)).toThrow(/and a real warning/);
  });

  it('says everything a failing call logged, its format arguments included', () => {
    function Formatted() {
      logTo({ method: 'error', message: 'bad prop %s on %s', rest: ['size', 'Widget'] });

      return null;
    }

    expect(() => mountElement(<Formatted />)).toThrow(/bad prop size on Widget/);
  });

  it('lets an expected error be reported by React, but not a component that logs the same error itself', () => {
    function Throws(): never {
      throw new Error('expected');
    }

    function Logs() {
      Reflect.apply(Reflect.get(console, 'warn'), console, [new Error('expected')]);

      return null;
    }

    class Catches extends Component<{ children: ReactNode }, { threw: boolean }> {
      override state = { threw: false };

      static getDerivedStateFromError() {
        return { threw: true };
      }

      override render() {
        return this.state.threw ? null : this.props.children;
      }
    }

    expect(() =>
      mountExpectingErrors({
        element: (
          <Catches>
            <Throws />
          </Catches>
        ),
        thrown: ['expected'],
      }),
    ).not.toThrow();
    expect(() => mountExpectingErrors({ element: <Logs />, thrown: ['expected'] })).toThrow(
      /expected/,
    );
  });

  it('gives the console back after a failure, so no spy is left behind', () => {
    function Noisy() {
      logTo({ method: 'error', message: 'some other warning' });

      return null;
    }

    expect(() => mountElement(<Noisy />)).toThrow();
    expect(isSpied('error')).toBe(false);
    expect(isSpied('warn')).toBe(false);
  });
});

describe('inAct', () => {
  function Counter(props: { onSet(set: (value: number) => void): void; noisy: boolean }) {
    const [value, setValue] = useState(0);

    props.onSet(setValue);

    if (props.noisy && value > 0) logTo({ method: 'error', message: 'noisy after an update' });

    return <span>{value}</span>;
  }

  it('applies the update React makes of a change', () => {
    let set: (value: number) => void = () => undefined;
    const renderer = mountElement(
      <Counter
        noisy={false}
        onSet={(setter) => {
          set = setter;
        }}
      />,
    );

    inAct(() => set(3));

    expect(renderer.toJSON()).toMatchObject({ children: ['3'] });
  });

  it('fails a render it causes that logs, which React does after the change returns', () => {
    let set: (value: number) => void = () => undefined;

    mountElement(
      <Counter
        noisy
        onSet={(setter) => {
          set = setter;
        }}
      />,
    );

    expect(() => inAct(() => set(1))).toThrow(/noisy after an update/);
  });
});
