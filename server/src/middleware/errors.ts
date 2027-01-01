import type { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { reportError } from '../utils/log.js';
import { safeUrl } from '../utils/safeUrl.js';
import { noteApiError } from '../services/ops/apiErrors.js';
import { issueWords } from './validate.js';

/* The fallbacks a person may see (UX copy audit, 20 Nov 2026): what happened and what to do, never a library's words. */
export const NO_SUCH_PAGE = 'No such page or record. It may have been removed, or the link is out of date.';
export const OUR_FAULT = 'Something went wrong on our side. Try again in a moment.';
export const ALREADY_THERE = 'Something with this name or number already exists. Change it and save again.';
export const UNREADABLE = 'The request could not be read. Reload the page and try again.';

/** The 500 sentence, with the reference support can look up. */
export const ourFault = (requestId?: string | null) => (requestId ? `${OUR_FAULT} If it keeps happening, give CLOR support this reference: ${requestId}.` : OUR_FAULT);

export function notFound(req: Request, res: Response) {
  res.status(404).json({ error: NO_SUCH_PAGE, code: 'NOT_FOUND' });
}

export function errorHandler(err: any, req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) return next(err);
  const supplied = Number(err?.status);
  let status = Number.isInteger(supplied) && supplied >= 400 && supplied <= 599 ? supplied : 500;
  let code = err?.expose && typeof err.code === 'string' ? err.code : status >= 500 ? 'SERVER_ERROR' : 'REQUEST_ERROR';
  let message = String(err?.message || OUR_FAULT);

  // Body parser / JSON parse errors
  if (err instanceof SyntaxError && String((err as any)?.type || '').includes('entity.parse.failed')) {
    status = 400;
    code = 'INVALID_JSON';
    message = UNREADABLE;
  }

  // Zod validation errors
  if (err instanceof ZodError) {
    status = 400;
    /* The schema's own words when it gave some; otherwise the answer named in words (middleware/validate.ts). */
    code = 'VALIDATION_ERROR';
    message = issueWords(err.issues?.[0]);
  }

  // Prisma known errors (avoid importing Prisma types; check shape)
  const prismaCode = String(err?.code || '').trim();
  const prismaName = String(err?.name || '').trim();
  if (prismaName === 'PrismaClientKnownRequestError') {
    if (prismaCode === 'P2002') {
      status = 409;
      code = 'ALREADY_EXISTS';
      message = ALREADY_THERE;
    }
  }

  // Never persist raw request URLs, parser input, or database messages locally.
  if (process.env.NODE_ENV === 'development') {
    console.error('API error', { method: req.method, path: safeUrl(req.originalUrl).split('?')[0], status, code, requestId: (req as any).id });
  }

  /* Production used to log nothing here at all: a 500 left no trace. Now each one goes to Error Reporting with its request id. */
  if (status >= 500) reportError(err, req, safeUrl);
  /* And a note for CLOR staff: enough of them together raise an alert (services/ops/apiErrors.ts). */
  if (status >= 500) noteApiError(err, req);

  // Unexpected 500s can carry internals (Prisma/driver text) in err.message —
  // never hand those to the client in production.
  /* `expose`: a plain sentence written for the person (a 503 "not changed", auditMutations.ts), never internals. */
  if (status >= 500 && process.env.NODE_ENV === 'production' && !err?.expose) {
    message = ourFault((req as any).id);
  }

  /* The id lets whoever saw the error quote it, and support find it in the logs. */
  res.status(status).json({ error: message, code, ...(status >= 500 && (req as any).id ? { requestId: (req as any).id } : {}) });
}
