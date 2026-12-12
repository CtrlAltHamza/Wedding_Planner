import { describe, it, expect } from 'vitest';
import { amountInput, amountMinor } from './money';
import { money } from './time';
describe('exact currency input and display', () => {
  it('keeps PKR paisa even when locale cash formatting hides decimals', () => {
    expect(amountMinor('100.01', 'PKR')).toBe(10001);
    expect(amountInput(10001, 'PKR')).toBe('100.01');
    expect(money(1, 'PKR')).toContain('0.01');
  });
  it('handles zero/three-decimal currencies and rejects floats, exponent notation and overflow', () => {
    expect(amountMinor('123', 'JPY')).toBe(123);
    expect(amountMinor('1.001', 'KWD')).toBe(1001);
    for (const input of ['1.001', '1e3', '-1', '1,000', '21474836.48'])
      expect(() => amountMinor(input, 'PKR')).toThrow();
    expect(() => amountMinor('1.1', 'JPY')).toThrow();
  });
});
