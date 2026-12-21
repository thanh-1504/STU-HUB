import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export const REQUEST_ID_HEADER = 'X-Request-Id';

// The client's id ends up in our logs, so only accept harmless characters.
const SAFE_ID = /^[\w-]{1,64}$/;

/** A middleware, not an interceptor, so unknown routes and rejected requests get an id too. */
export function requestId(req: Request, res: Response, next: NextFunction) {
  const incoming = req.get(REQUEST_ID_HEADER);
  const id = incoming && SAFE_ID.test(incoming) ? incoming : randomUUID();
  res.setHeader(REQUEST_ID_HEADER, id);
  next();
}
