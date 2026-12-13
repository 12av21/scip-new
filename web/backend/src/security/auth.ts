import crypto from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ScipStore } from '../db/store.js';
import type { User, UserRole } from '../models/types.js';

export function asyncHandler<TReq extends Request = AuthenticatedRequest>(
  fn: (req: TReq, res: Response, next: NextFunction) => unknown
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req as TReq, res, next)).catch(next);
  };
}

const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

function getTokenSecret(): string {
  const configured = process.env.SCIP_TOKEN_SECRET?.trim();
  return configured && configured.length > 0 ? configured : EPHEMERAL_FALLBACK_SECRET;
}

export const SAFE_UPLOAD_URL_REGEX =
  /^\/uploads\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp)$/i;

export function isSafeUploadUrl(value: string): boolean {
  return SAFE_UPLOAD_URL_REGEX.test(value.trim());
}

/**
 * Neutralizes spreadsheet formula injection (=, +, -, @, tab, CR) and applies RFC 4180 CSV quoting.
 */
export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  let str = String(value).replace(/\r\n|\r|\n/g, ' ');
  if (/^[=+\-@\t]/.test(str)) {
    str = `'${str}`;
  }
  if (str.includes(',') || str.includes('"') || str.includes("'")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export interface TokenPayload {
  sub: string;
  iat: number;
  exp: number;
  nonce: string;
}

export interface AuthenticatedRequest extends Request {
  user?: User;
  tokenPayload?: TokenPayload;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const expected = Buffer.from(keyHex, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, 'utf8');
  const bBuf = Buffer.from(b, 'utf8');
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

export function signAuthToken(userId: string): string {
  const now = Date.now();
  const payload: TokenPayload = {
    sub: userId,
    iat: now,
    exp: now + TOKEN_TTL_MS,
    nonce: crypto.randomBytes(12).toString('hex'),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto
    .createHmac('sha256', getTokenSecret())
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

export function verifyAuthToken(token: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getTokenSecret())
    .update(encodedPayload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const decoded = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as TokenPayload;
    if (
      !decoded.sub ||
      !decoded.nonce ||
      typeof decoded.exp !== 'number' ||
      typeof decoded.iat !== 'number' ||
      decoded.exp < Date.now()
    ) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export function createAuthMiddleware(db: ScipStore) {
  async function extractAuth(req: Request): Promise<{ user: User; payload: TokenPayload } | null> {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.slice(7).trim();
    if (!token) return null;
    const payload = verifyAuthToken(token);
    if (!payload) return null;
    if (await db.isTokenRevoked(payload.nonce)) return null;
    const dbUser = await db.getUserById(payload.sub);
    if (!dbUser || dbUser.status !== 'active') return null;
    if (dbUser.tokenNotBeforeMs > 0 && payload.iat < dbUser.tokenNotBeforeMs) return null;
    return { user: db.stripAuth(dbUser), payload };
  }

  function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
    extractAuth(req)
      .then((auth) => {
        if (!auth) {
          res.status(401).json({ error: 'Authentication required. Provide a valid Bearer token.' });
          return;
        }
        req.user = auth.user;
        req.tokenPayload = auth.payload;
        next();
      })
      .catch(next);
  }

  function optionalAuth(req: AuthenticatedRequest, _res: Response, next: NextFunction): void {
    extractAuth(req)
      .then((auth) => {
        if (auth) {
          req.user = auth.user;
          req.tokenPayload = auth.payload;
        }
        next();
      })
      .catch(next);
  }

  function requireRole(...allowedRoles: UserRole[]) {
    return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
      if (!req.user) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (!allowedRoles.includes(req.user.role)) {
        const user = req.user;
        db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action: 'RBAC_ACCESS_DENIED',
          module: 'security',
          recordId: req.path,
          userId: user.id,
          userEmail: user.email,
          userRole: user.role,
          details: `Denied ${req.method} ${req.path} for role ${user.role}`,
          timestamp: new Date().toISOString(),
        })
          .then(() => {
            res.status(403).json({ error: 'Insufficient permissions for this operation.' });
          })
          .catch(next);
        return;
      }
      next();
    };
  }

  return { requireAuth, optionalAuth, requireRole };
}

export function createRateLimiter(windowMs: number, maxRequests: number) {
  const hits = new Map<string, { count: number; resetAt: number }>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    if (hits.size > 1000) {
      for (const [k, v] of hits.entries()) {
        if (v.resetAt <= now) hits.delete(k);
      }
    }
    const entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    if (entry.count >= maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({ error: 'Too many requests. Please slow down and retry shortly.' });
      return;
    }
    entry.count += 1;
    next();
  };
}
