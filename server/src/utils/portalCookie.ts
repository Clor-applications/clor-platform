import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';

export const PORTAL_COOKIE = 'clor_portal';
export const PORTAL_HEADER = 'x-portal-session';
const options = () => ({
  path: '/api/portal',
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'strict' as const,
});

// The public device id binds this page to the employee who opened it. It has
// no authority without the signed cookie and the database session check.
export function portalCredential(req: Request) {
  const authorization = req.get('authorization');
  if (authorization) return /^bearer /i.test(authorization) ? authorization.slice(7).trim() : '';
  if (!req.get(PORTAL_HEADER)) return '';
  return String(req.cookies?.[PORTAL_COOKIE] || '');
}

export function portalReply(req: Request, res: Response, token: string, sessionId: string) {
  res.set('Cache-Control', 'no-store');
  // Installed clients and older frontends use the existing bearer protocol.
  if (!req.get(PORTAL_HEADER)) return { token };
  // Only called with a locally issued or previously verified JWT. Migration
  // preserves the original expiry, including a shorter configured lifetime.
  const payload = jwt.decode(token);
  if (!payload || typeof payload === 'string' || !payload.exp || payload.sid !== sessionId) throw new Error('Invalid portal session');
  res.cookie(PORTAL_COOKIE, token, { ...options(), expires: new Date(payload.exp * 1000) });
  return { sessionId };
}

export function clearPortalCookie(req: Request, res: Response) {
  if (req.get(PORTAL_HEADER)) res.clearCookie(PORTAL_COOKIE, options());
}
