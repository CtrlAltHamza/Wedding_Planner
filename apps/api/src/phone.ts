import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

const e164 = /^\+[1-9]\d{7,14}$/;

function key(master: string, purpose: string) {
  if (!/^[a-fA-F0-9]{64}$/.test(master)) throw new Error('Invalid phone encryption configuration');
  return Buffer.from(hkdfSync('sha256', Buffer.from(master, 'hex'), Buffer.alloc(0), purpose, 32));
}

export function encryptPhone(phone: string, weddingId: string, master: string) {
  if (!e164.test(phone)) throw new Error('Phone must use E.164 format');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(master, 'phone-encryption-v1'), iv);
  cipher.setAAD(Buffer.from(weddingId));
  const encrypted = Buffer.concat([cipher.update(phone, 'utf8'), cipher.final()]);
  return [
    '1',
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    encrypted.toString('base64url'),
  ].join('.');
}

export function decryptPhone(value: string, weddingId: string, master: string) {
  if (value.length > 512) throw new Error('Invalid encrypted phone');
  const [version, iv, tag, encrypted, extra] = value.split('.');
  if (version !== '1' || !iv || !tag || !encrypted || extra !== undefined)
    throw new Error('Invalid encrypted phone');
  const decipher = createDecipheriv(
    'aes-256-gcm',
    key(master, 'phone-encryption-v1'),
    Buffer.from(iv, 'base64url'),
  );
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  decipher.setAAD(Buffer.from(weddingId));
  const phone = Buffer.concat([
    decipher.update(Buffer.from(encrypted, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
  if (!e164.test(phone)) throw new Error('Invalid decrypted phone');
  return phone;
}

export function phoneHash(phone: string, weddingId: string, master: string) {
  if (!e164.test(phone)) throw new Error('Phone must use E.164 format');
  return createHmac('sha256', key(master, 'phone-index-v1'))
    .update(`${weddingId}:${phone}`)
    .digest('hex');
}
