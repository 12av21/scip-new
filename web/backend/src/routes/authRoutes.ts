import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { ScipStore } from '../db/store.js';
import type { User } from '../models/types.js';
import {
  asyncHandler,
  type AuthenticatedRequest,
  hashPassword,
  signAuthToken,
  timingSafeStringEqual,
  verifyPassword,
} from '../security/auth.js';

const RegisterSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(150),
  password: z.string().min(8).max(128),
  phone: z.string().trim().max(24).optional(),
  preferredLanguage: z.enum(['EN', 'HI']).optional(),
});

const LoginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1).max(128),
});

const BootstrapAdminSchema = z.object({
  password: z.string().min(8).max(128),
});

const ProfileUpdateSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  phone: z.string().trim().max(24).nullable().optional(),
  preferredLanguage: z.enum(['EN', 'HI']).optional(),
});

export function createAuthRoutes(
  db: ScipStore,
  requireAuth: (req: AuthenticatedRequest, res: any, next: any) => void
): Router {
  const router = Router();

  router.get(
    '/bootstrap-status',
    asyncHandler(async (_req, res) => {
      const envPasscode = process.env.SCIP_ADMIN_PASSCODE?.trim();
      const [hasAdminPw, settings] = await Promise.all([
        db.hasAnyAdminWithPassword(),
        db.getSystemSettings(),
      ]);
      const needsAdminClaim = !envPasscode && !hasAdminPw;
      res.json({
        needsAdminClaim,
        allowCitizenRegistration: settings.allowCitizenRegistration,
      });
    })
  );

  // One-time atomic admin setup claim when no SCIP_ADMIN_PASSCODE or saved admin hash exists
  router.post(
    '/bootstrap-admin',
    asyncHandler(async (req, res) => {
      const envPasscode = process.env.SCIP_ADMIN_PASSCODE?.trim();
      if (envPasscode || (await db.hasAnyAdminWithPassword())) {
        res.status(403).json({ error: 'Administrator credentials are already configured.' });
        return;
      }

      const parsed = BootstrapAdminSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Password must be at least 8 characters.' });
        return;
      }

      const adminUser = await db.getUserByEmail('admin@scip.gov');
      if (!adminUser) {
        res.status(500).json({ error: 'Seeded administrator account missing.' });
        return;
      }

      const now = new Date().toISOString();
      const updated: User = { ...db.stripAuth(adminUser), updatedAt: now };
      await db.withTransaction(async () => {
        await db.upsertUser(updated, hashPassword(parsed.data.password));
        await db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action: 'ADMIN_CREDENTIALS_CLAIMED',
          module: 'auth',
          recordId: updated.id,
          userId: updated.id,
          userEmail: updated.email,
          userRole: updated.role,
          details: 'Super Administrator claimed first-run portal credentials.',
          timestamp: now,
        });
      });

      const token = signAuthToken(updated.id);
      res.status(201).json({ token, user: updated });
    })
  );

  router.post(
    '/register',
    asyncHandler(async (req, res) => {
      const settings = await db.getSystemSettings();
      if (!settings.allowCitizenRegistration) {
        res.status(403).json({ error: 'Self-registration is currently disabled by administrator.' });
        return;
      }

      const parsed = RegisterSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid registration details.', details: parsed.error.flatten() });
        return;
      }

      const existing = await db.getUserByEmail(parsed.data.email);
      if (existing) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }

      const now = new Date().toISOString();
      // Always enforce role='citizen' regardless of any extra fields sent in body
      const newUser: User = {
        id: `USR-CIT-${crypto.randomInt(1000, 9999)}`,
        name: parsed.data.name,
        email: parsed.data.email.toLowerCase(),
        role: 'citizen',
        departmentId: null,
        departmentName: null,
        phone: parsed.data.phone ?? null,
        status: 'active',
        emailVerified: true,
        phoneVerified: Boolean(parsed.data.phone),
        preferredLanguage: parsed.data.preferredLanguage ?? 'EN',
        createdAt: now,
        updatedAt: now,
      };

      await db.withTransaction(async () => {
        await db.upsertUser(newUser, hashPassword(parsed.data.password));
        await db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action: 'USER_REGISTERED',
          module: 'auth',
          recordId: newUser.id,
          userId: newUser.id,
          userEmail: newUser.email,
          userRole: 'citizen',
          details: `Citizen registered web account (${newUser.email})`,
          timestamp: now,
        });
      });

      const token = signAuthToken(newUser.id);
      res.status(201).json({ token, user: newUser });
    })
  );

  router.post(
    '/login',
    asyncHandler(async (req, res) => {
      const parsed = LoginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Email and password are required.' });
        return;
      }

      const userRow = await db.getUserByEmail(parsed.data.email);
      if (!userRow) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }
      if (userRow.status !== 'active') {
        res.status(403).json({ error: 'This account has been suspended by an administrator.' });
        return;
      }

      const envAdminPasscode = process.env.SCIP_ADMIN_PASSCODE?.trim();
      const isAdminEnvOverride =
        userRow.role === 'admin' &&
        Boolean(envAdminPasscode) &&
        timingSafeStringEqual(envAdminPasscode!, parsed.data.password);

      const validStored = userRow.passwordHash ? verifyPassword(parsed.data.password, userRow.passwordHash) : false;

      if (!isAdminEnvOverride && !validStored) {
        await db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action: 'LOGIN_FAILED',
          module: 'auth',
          recordId: userRow.id,
          userId: userRow.id,
          userEmail: userRow.email,
          userRole: userRow.role,
          details: 'Failed password authentication attempt',
          timestamp: new Date().toISOString(),
        });
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      const safeUser = db.stripAuth(userRow);
      await db.insertAuditLog({
        id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
        action: 'LOGIN_SUCCESS',
        module: 'auth',
        recordId: safeUser.id,
        userId: safeUser.id,
        userEmail: safeUser.email,
        userRole: safeUser.role,
        details: `Authenticated via SCIP Web (${safeUser.role})`,
        timestamp: new Date().toISOString(),
      });

      const token = signAuthToken(safeUser.id);
      res.json({ token, user: safeUser });
    })
  );

  router.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  router.patch(
    '/profile',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsed = ProfileUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid profile update payload.' });
        return;
      }
      const existing = await db.getUserById(req.user!.id);
      if (!existing) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      const updated: User = {
        ...db.stripAuth(existing),
        name: parsed.data.name ?? existing.name,
        phone: parsed.data.phone !== undefined ? parsed.data.phone : existing.phone,
        preferredLanguage: parsed.data.preferredLanguage ?? existing.preferredLanguage,
        updatedAt: new Date().toISOString(),
      };
      await db.upsertUser(updated);
      res.json({ user: updated });
    })
  );

  router.post(
    '/logout',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      await db.withTransaction(async () => {
        if (req.tokenPayload) {
          await db.revokeToken(req.tokenPayload.nonce, req.user!.id, req.tokenPayload.exp);
        }
        await db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action: 'USER_LOGOUT',
          module: 'auth',
          recordId: req.user!.id,
          userId: req.user!.id,
          userEmail: req.user!.email,
          userRole: req.user!.role,
          details: 'Signed out and revoked active Bearer session token',
          timestamp: new Date().toISOString(),
        });
      });
      res.json({ ok: true });
    })
  );

  return router;
}
