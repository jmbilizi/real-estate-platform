import { createHash, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import { errorBody } from '@media/contracts';

const MINIMUM_KEY_LENGTH = 32;
const BAD_KEY_BODY = errorBody('unauthenticated', 'A valid internal key is required.');
const digest = (value: string): Buffer => createHash('sha256').update(value, 'utf8').digest();

/** Constant time: both sides are hashed to one length first. */
function isKeyValid(presented: string | undefined, key: string | undefined): boolean {
  if (key === undefined || key.length < MINIMUM_KEY_LENGTH || !presented) return false;
  return timingSafeEqual(digest(presented), digest(key));
}

/**
 * Guards an `/internal/*` route with `X-Internal-Key`. An unusable key, such as the committed
 * placeholder, gives 401.
 */
export function requireInternalKey(readKey: () => string | undefined): RequestHandler {
  return (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!isKeyValid(req.get('X-Internal-Key'), readKey())) {
      res.status(401).json(BAD_KEY_BODY);
      return;
    }
    next();
  };
}
