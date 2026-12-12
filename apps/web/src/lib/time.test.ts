import { describe, it, expect } from 'vitest';
import { zonedInstant, localTime, offsetOptions, countdown, money } from './time';
describe('wedding-zone calendar and event conversion', () => {
  it('uses the chosen zone rather than the browser or machine zone', () => {
    expect(zonedInstant('2027-06-01T18:00', 'Asia/Karachi')).toBe('2027-06-01T13:00:00.000Z');
    expect(localTime('2027-06-01T13:00:00Z', 'Asia/Karachi')).toBe('2027-06-01T18:00');
    expect(
      countdown('2027-06-01', 'Asia/Karachi', Date.parse('2027-05-31T19:00:00Z')).finished,
    ).toBe(true);
  });
  it('rejects DST gaps and requires explicit offset selection for repeated times', () => {
    expect(() => zonedInstant('2027-03-14T02:30', 'America/New_York')).toThrow('real local time');
    const choices = offsetOptions('2027-11-07T01:30', 'America/New_York');
    expect(choices).toHaveLength(2);
    expect(() => zonedInstant('2027-11-07T01:30', 'America/New_York')).toThrow('occurs twice');
    expect(zonedInstant('2027-11-07T01:30', 'America/New_York', -240)).toBe(
      '2027-11-07T05:30:00.000Z',
    );
    expect(zonedInstant('2027-11-07T01:30', 'America/New_York', -300)).toBe(
      '2027-11-07T06:30:00.000Z',
    );
  });
  it('formats integer minor units according to currency precision', () => {
    expect(money(10000, 'PKR')).toContain('100');
    expect(money(100, 'JPY')).toContain('100');
  });
});
