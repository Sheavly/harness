import { describe, expect, it } from 'vitest';
import { effortFor } from '../effort.utils.js';

describe('effortFor', () => {
  it('passes the effort through under standard, including none', () => {
    expect(effortFor({ effort: 'low', handling: 'standard' })).toBe('low');
    expect(effortFor({ effort: 'high', handling: 'standard' })).toBe('high');
    expect(effortFor({ effort: undefined, handling: 'standard' })).toBeUndefined();
  });

  it('moves only high to extreme under no-high', () => {
    expect(effortFor({ effort: 'high', handling: 'no-high' })).toBe('extreme');
    expect(effortFor({ effort: 'low', handling: 'no-high' })).toBe('low');
    expect(effortFor({ effort: 'medium', handling: 'no-high' })).toBe('medium');
    expect(effortFor({ effort: 'extreme', handling: 'no-high' })).toBe('extreme');
  });

  it('drops the effort under off', () => {
    expect(effortFor({ effort: 'extreme', handling: 'off' })).toBeUndefined();
  });
});
