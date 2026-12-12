import { timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { RequestHandler } from 'express';
import { ApiError } from './errors.js';
export function trustedFrontendProxy(secret: string | undefined): RequestHandler {
  return (req, _res, next) => {
    const proof = req.get('X-Planner-Proxy-Auth'),
      clientIp = req.get('X-Planner-Client-IP');
    if (proof === undefined && clientIp === undefined) {
      next();
      return;
    }
    if (
      !secret ||
      !proof ||
      !clientIp ||
      !/^[a-fA-F0-9]{64}$/.test(proof) ||
      !isIP(clientIp) ||
      !timingSafeEqual(Buffer.from(proof, 'hex'), Buffer.from(secret, 'hex'))
    ) {
      next(new ApiError(403, 'PROXY_INVALID', 'The proxy request could not be verified'));
      return;
    }
    // The proof is added by Vercel's server-side middleware, never by browser code.
    // Only this authenticated hop can override the client address used by all limiters.
    Object.defineProperty(req, 'ip', { value: clientIp, configurable: true });
    next();
  };
}
