import { currencyDigits } from './time';
export function amountInput(minor: number, currency: string) {
  const digits = currencyDigits(currency),
    scale = 10n ** BigInt(digits),
    value = BigInt(minor);
  return String(value / scale) + (digits ? '.' + String(value % scale).padStart(digits, '0') : '');
}
export function amountMinor(input: string, currency: string) {
  const digits = currencyDigits(currency),
    pattern = new RegExp('^[0-9]+(?:[.][0-9]{1,' + Math.max(1, digits) + '})?$');
  if (!pattern.test(input) || (!digits && input.includes('.')))
    throw new Error('Enter an amount with at most ' + digits + ' decimal places, without commas.');
  const [whole, fraction = ''] = input.split('.'),
    value = BigInt(whole!) * 10n ** BigInt(digits) + BigInt(fraction.padEnd(digits, '0') || '0');
  if (value > 2147483647n) throw new Error('The amount exceeds the supported per-record limit.');
  return Number(value);
}
