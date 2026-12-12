import { describe, it, expect } from 'vitest';
import { backendOrigin } from './endpoints';
describe('split-hosted backend endpoints', () => {
  it('defaults to the same origin and accepts secure or loopback endpoints', () => {
    expect(backendOrigin(undefined)).toBeUndefined();
    expect(backendOrigin('https://api.onrender.com')).toBe('https://api.onrender.com');
    expect(backendOrigin('http://127.0.0.1:3001')).toBe('http://127.0.0.1:3001');
  });
  it('rejects insecure remote origins, userinfo, paths and queries', () => {
    for (const value of [
      'http://api.onrender.com',
      'https://user:password@api.onrender.com',
      'https://api.onrender.com/path',
      'https://api.onrender.com?token=secret',
      'javascript:alert(1)',
    ])
      expect(() => backendOrigin(value)).toThrow();
  });
});
