import { DateTime } from 'luxon';
export function localTime(instant: string, zone: string) {
  return DateTime.fromISO(instant, { setZone: true }).setZone(zone).toFormat("yyyy-LL-dd'T'HH:mm");
}
export function offsetOptions(local: string, zone: string) {
  const value = DateTime.fromISO(local, { zone });
  if (!value.isValid || value.toFormat("yyyy-LL-dd'T'HH:mm") !== local) return [];
  return value
    .getPossibleOffsets()
    .map((item) => ({ offset: item.offset, label: 'UTC' + item.toFormat('ZZ') }));
}
export function zonedInstant(local: string, zone: string, offset?: number): string {
  const value = DateTime.fromISO(local, { zone });
  if (!value.isValid || value.toFormat("yyyy-LL-dd'T'HH:mm") !== local)
    throw new Error('Choose a real local time in the selected timezone.');
  const options = value.getPossibleOffsets();
  if (options.length > 1 && offset === undefined)
    throw new Error('This time occurs twice. Choose its UTC offset.');
  const selected = offset === undefined ? value : options.find((item) => item.offset === offset);
  if (!selected) throw new Error('Choose a valid UTC offset.');
  const result = selected.toUTC().toISO();
  if (!result) throw new Error('Invalid event time');
  return result;
}
export function eventTime(instant: string, zone: string) {
  return DateTime.fromISO(instant, { setZone: true })
    .setZone(zone)
    .toFormat('ccc, d LLL yyyy · h:mm a');
}
export function calendarDay(day: string) {
  return DateTime.fromISO(day.slice(0, 10), { zone: 'UTC' }).toFormat('d LLLL yyyy');
}
export function countdown(day: string, zone: string, now = Date.now()) {
  const target = DateTime.fromISO(day.slice(0, 10), { zone }).startOf('day').toMillis(),
    seconds = Math.max(0, Math.floor((target - now) / 1000));
  return {
    days: Math.floor(seconds / 86400),
    hours: Math.floor((seconds % 86400) / 3600),
    minutes: Math.floor((seconds % 3600) / 60),
    seconds: seconds % 60,
    finished: target <= now,
  };
}
// Accounting minor units follow ISO 4217, not locale cash-display rounding.
export function currencyDigits(currency: string) {
  if (
    [
      'BIF',
      'CLP',
      'DJF',
      'GNF',
      'ISK',
      'JPY',
      'KMF',
      'KRW',
      'PYG',
      'RWF',
      'UGX',
      'UYI',
      'VND',
      'VUV',
      'XAF',
      'XOF',
      'XPF',
    ].includes(currency)
  )
    return 0;
  if (['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND'].includes(currency)) return 3;
  if (['CLF', 'UYW'].includes(currency)) return 4;
  return 2;
}
export function money(minor: number, currency: string) {
  if (!Number.isSafeInteger(minor)) throw new Error('Unsupported monetary amount');
  const digits = currencyDigits(currency),
    formatter = new Intl.NumberFormat('en-PK', {
      style: 'currency',
      currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  const scale = 10n ** BigInt(digits),
    value = BigInt(minor),
    whole = value / scale;
  const fraction = (value < 0n ? -(value % scale) : value % scale).toString().padStart(digits, '0');
  return formatter
    .formatToParts(value < 0n && whole === 0n ? -0 : whole)
    .map((part) => (part.type === 'fraction' ? fraction : part.value))
    .join('');
}
