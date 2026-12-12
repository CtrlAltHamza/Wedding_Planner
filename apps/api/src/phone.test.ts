import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decryptPhone, encryptPhone, phoneHash } from './phone.js';

describe('phone storage', () => {
  const master = randomBytes(32).toString('hex');
  const wedding = randomUUID();
  const phone = '+12025550101';

  it('round trips E.164 values using unique authenticated ciphertext', () => {
    const first = encryptPhone(phone, wedding, master);
    expect(decryptPhone(first, wedding, master)).toBe(phone);
    expect(first).not.toContain(phone);
    expect(first).not.toBe(encryptPhone(phone, wedding, master));
  });

  it('rejects tampering, wrong keys, and movement between tenants', () => {
    const encrypted = encryptPhone(phone, wedding, master);
    expect(() => decryptPhone(encrypted, randomUUID(), master)).toThrow();
    expect(() => decryptPhone(encrypted, wedding, randomBytes(32).toString('hex'))).toThrow();
    const pieces = encrypted.split('.');
    pieces[3] = Buffer.from('tampered').toString('base64url');
    expect(() => decryptPhone(pieces.join('.'), wedding, master)).toThrow();
  });

  it('supports tenant-scoped deduplication without storing plaintext', () => {
    expect(phoneHash(phone, wedding, master)).toBe(phoneHash(phone, wedding, master));
    expect(phoneHash(phone, wedding, master)).not.toBe(phoneHash(phone, randomUUID(), master));
    expect(phoneHash(phone, wedding, master)).toMatch(/^[a-f0-9]{64}$/);
  });

  it('refuses invalid phone formats, envelopes, and encryption configuration', () => {
    for (const invalid of ['03001234567', '+0123456789', '+123', 'plain text']) {
      expect(() => encryptPhone(invalid, wedding, master)).toThrow();
      expect(() => phoneHash(invalid, wedding, master)).toThrow();
    }
    expect(() => encryptPhone(phone, wedding, 'invalid')).toThrow();
    expect(() => decryptPhone('2.bad.envelope.value', wedding, master)).toThrow();
    expect(() => decryptPhone('x'.repeat(513), wedding, master)).toThrow();
  });
});
