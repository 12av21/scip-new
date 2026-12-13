import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { isValidPinCode } from '../ai/indiaCivicIntelligence.js';
import type { ScipIntelligenceService } from '../ai/intelligenceService.js';
import type { ScipStore } from '../db/store.js';
import type { Report, ReportCategory, UrgencyLevel, User, UserRole } from '../models/types.js';
import { asyncHandler, type AuthenticatedRequest, hashPassword, isSafeUploadUrl } from '../security/auth.js';

const CreateUserSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email(),
  role: z.enum(['citizen', 'officer', 'dept_officer', 'analyst', 'authority', 'admin']),
  departmentId: z.string().nullable().optional(),
  phone: z.string().max(24).nullable().optional(),
  password: z.string().min(8).max(128),
});

const UpdateUserSchema = z.object({
  role: z.enum(['citizen', 'officer', 'dept_officer', 'analyst', 'authority', 'admin']).optional(),
  departmentId: z.string().nullable().optional(),
  status: z.enum(['active', 'suspended']).optional(),
  password: z.string().min(8).max(128).optional(),
});

const CreateDeptSchema = z.object({
  code: z.string().trim().min(2).max(10),
  name: z.string().trim().min(3).max(120),
  description: z.string().trim().min(5).max(500),
  headName: z.string().trim().min(2).max(100),
  email: z.string().trim().email(),
  phone: z.string().trim().min(4).max(30),
  categoriesCovered: z.array(z.string()).default([]),
});

const UpdateSettingsSchema = z.object({
  platformName: z.string().trim().min(3).max(140).optional(),
  responsibleAiNotice: z.string().trim().min(10).max(500).optional(),
  autoClusterRadiusMeters: z.number().int().min(100).max(5000).optional(),
  autoClusterWindowHours: z.number().int().min(1).max(336).optional(),
  allowCitizenRegistration: z.boolean().optional(),
});

const AndroidSyncPushSchema = z.object({
  deviceId: z.string().trim().min(3).max(100),
  idempotencyKey: z.string().trim().min(4).max(128).optional(),
  withdrawnIds: z.array(z.string().trim().min(3).max(60)).max(50).default([]),
  reports: z
    .array(
      z.object({
        id: z.string().trim().min(3).max(60),
        title: z.string().trim().min(5).max(160),
        description: z.string().trim().min(12).max(3000),
        category: z.enum([
          'Water & Drainage',
          'Roads & Traffic',
          'Public Sanitation',
          'Power & Lighting',
          'Parks & Environment',
          'Structural Safety',
          'Public Health',
          'Noise & Disturbance',
        ]),
        locationName: z.string().trim().min(2).max(160),
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
        urgency: z.enum(['low', 'medium', 'high', 'critical']),
        pinCode: z.string().trim().nullable().optional(),
        images: z
          .array(z.string().trim().max(240).refine(isSafeUploadUrl, 'Image URL must reference a validated /uploads/ file.'))
          .max(4)
          .optional(),
        locationSource: z.enum(['gps', 'manual_map', 'geocoded', 'preset', 'unverified']).default('gps'),
        createdAt: z.string().optional(),
        clientUpdatedAt: z.string().optional(),
      })
    )
    .max(50)
    .default([]),
});

function isValidIsoTimestamp(value: string): boolean {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(value)) {
    return false;
  }
  return !Number.isNaN(Date.parse(value));
}

export function createAdminRoutes(params: {
  db: ScipStore;
  requireRole: (...roles: UserRole[]) => any;
}): Router {
  const { db, requireRole } = params;
  const router = Router();

  router.use(requireRole('admin'));

  router.get(
    '/users',
    asyncHandler(async (_req, res) => {
      res.json({ users: await db.listUsers() });
    })
  );

  router.post(
    '/users',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsed = CreateUserSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid operator user payload.', details: parsed.error.flatten() });
        return;
      }

      if (await db.getUserByEmail(parsed.data.email)) {
        res.status(409).json({ error: 'Email already registered.' });
        return;
      }

      const departments = parsed.data.departmentId ? await db.listDepartments() : [];
      const dept = parsed.data.departmentId
        ? departments.find((d) => d.id === parsed.data.departmentId) ?? null
        : null;
      if (parsed.data.departmentId && !dept) {
        res.status(400).json({ error: 'Selected departmentId does not exist.' });
        return;
      }
      if (parsed.data.role === 'dept_officer' && !dept) {
        res.status(400).json({ error: 'Department Desk Officers must be assigned to a valid department.' });
        return;
      }

      const now = new Date().toISOString();
      const user: User = {
        id: `USR-${parsed.data.role.toUpperCase()}-${crypto.randomInt(100, 999)}`,
        name: parsed.data.name,
        email: parsed.data.email.toLowerCase(),
        role: parsed.data.role,
        departmentId: dept?.id ?? null,
        departmentName: dept?.name ?? null,
        phone: parsed.data.phone ?? null,
        status: 'active',
        emailVerified: true,
        phoneVerified: Boolean(parsed.data.phone),
        preferredLanguage: 'EN',
        createdAt: now,
        updatedAt: now,
      };

      await db.withTransaction(async () => {
        await db.upsertUser(user, hashPassword(parsed.data.password));
        await db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action: 'ADMIN_USER_CREATED',
          module: 'admin',
          recordId: user.id,
          userId: req.user!.id,
          userEmail: req.user!.email,
          userRole: 'admin',
          details: `Created user ${user.email} with role ${user.role}`,
          timestamp: now,
        });
      });

      res.status(201).json({ user });
    })
  );

  router.patch(
    '/users/:id',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const target = await db.getUserById(String(req.params.id));
      if (!target) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      const parsed = UpdateUserSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid user update payload.' });
        return;
      }

      const nextRole = parsed.data.role ?? target.role;
      const nextStatus = parsed.data.status ?? target.status;

      if (target.id === req.user!.id && nextStatus === 'suspended') {
        res.status(400).json({ error: 'Administrators cannot suspend their own active account.' });
        return;
      }
      if (
        target.role === 'admin' &&
        target.status === 'active' &&
        (nextRole !== 'admin' || nextStatus !== 'active') &&
        (await db.countActiveAdmins()) <= 1
      ) {
        res.status(400).json({ error: 'Cannot demote or suspend the last active administrator account.' });
        return;
      }

      const deptIdToResolve = parsed.data.departmentId !== undefined ? parsed.data.departmentId : target.departmentId;
      const departments = deptIdToResolve ? await db.listDepartments() : [];
      const dept = deptIdToResolve ? departments.find((d) => d.id === deptIdToResolve) ?? null : null;

      if (parsed.data.departmentId && !dept) {
        res.status(400).json({ error: 'Selected departmentId does not exist.' });
        return;
      }
      if (nextRole === 'dept_officer' && !dept) {
        res.status(400).json({ error: 'Department Desk Officers must be assigned to a valid department.' });
        return;
      }

      const nowMs = Date.now();
      const now = new Date(nowMs).toISOString();
      const shouldInvalidateTokens =
        Boolean(parsed.data.password) || nextRole !== target.role || nextStatus !== target.status;

      const updated: User = {
        ...db.stripAuth(target),
        role: nextRole,
        departmentId: dept?.id ?? null,
        departmentName: dept?.name ?? null,
        status: nextStatus,
        updatedAt: now,
      };

      await db.withTransaction(async () => {
        await db.upsertUser(
          updated,
          parsed.data.password ? hashPassword(parsed.data.password) : undefined,
          shouldInvalidateTokens ? nowMs + 1 : undefined
        );
        await db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action: 'ADMIN_USER_UPDATED',
          module: 'admin',
          recordId: updated.id,
          userId: req.user!.id,
          userEmail: req.user!.email,
          userRole: 'admin',
          details: `Updated ${updated.email}: role=${updated.role}, status=${updated.status}${parsed.data.password ? ' (password rotated, sessions revoked)' : ''}`,
          timestamp: now,
        });
      });

      res.json({ user: updated });
    })
  );

  router.post(
    '/departments',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsed = CreateDeptSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid department payload.' });
        return;
      }

      const now = new Date().toISOString();
      const dept = {
        id: `DEP-${parsed.data.code.toUpperCase()}`,
        code: parsed.data.code.toUpperCase(),
        name: parsed.data.name,
        description: parsed.data.description,
        headName: parsed.data.headName,
        email: parsed.data.email,
        phone: parsed.data.phone,
        activeIncidentsCount: 0,
        categoriesCovered: parsed.data.categoriesCovered as ReportCategory[],
        createdAt: now,
      };

      await db.withTransaction(async () => {
        await db.upsertDepartment(dept);
        await db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action: 'DEPARTMENT_UPSERTED',
          module: 'admin',
          recordId: dept.id,
          userId: req.user!.id,
          userEmail: req.user!.email,
          userRole: 'admin',
          details: `Added/updated department ${dept.code} (${dept.name})`,
          timestamp: now,
        });
      });

      res.status(201).json({ department: dept });
    })
  );

  router.get(
    '/data-sources',
    asyncHandler(async (_req, res) => {
      res.json({ dataSources: await db.listDataSources() });
    })
  );

  router.patch(
    '/data-sources/:id',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const status = req.body?.status === 'active' ? 'active' : req.body?.status === 'paused' ? 'paused' : null;
      if (!status) {
        res.status(400).json({ error: 'Status must be active or paused.' });
        return;
      }
      await db.withTransaction(async () => {
        await db.toggleDataSource(String(req.params.id), status);
        await db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action: 'DATA_SOURCE_TOGGLED',
          module: 'admin',
          recordId: String(req.params.id),
          userId: req.user!.id,
          userEmail: req.user!.email,
          userRole: 'admin',
          details: `Set data source ${req.params.id} status -> ${status}`,
          timestamp: new Date().toISOString(),
        });
      });
      res.json({ dataSources: await db.listDataSources() });
    })
  );

  router.get(
    '/audit-logs',
    asyncHandler(async (req, res) => {
      const limit = Math.min(250, Math.max(10, Number(req.query.limit) || 100));
      res.json({ auditLogs: await db.listAuditLogs(limit) });
    })
  );

  router.get(
    '/settings',
    asyncHandler(async (_req, res) => {
      res.json({ settings: await db.getSystemSettings() });
    })
  );

  router.patch(
    '/settings',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsed = UpdateSettingsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid settings update.' });
        return;
      }
      const current = await db.getSystemSettings();
      const updated = { ...current, ...parsed.data };
      await db.withTransaction(async () => {
        await db.updateSystemSettings(updated);
        await db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action: 'SETTINGS_UPDATED',
          module: 'admin',
          recordId: 'core',
          userId: req.user!.id,
          userEmail: req.user!.email,
          userRole: 'admin',
          details: 'Updated system governance and clustering thresholds',
          timestamp: new Date().toISOString(),
        });
      });
      res.json({ settings: updated });
    })
  );

  return router;
}

export function createAndroidSyncRoutes(params: {
  db: ScipStore;
  ai: ScipIntelligenceService;
  requireAuth: (req: AuthenticatedRequest, res: any, next: any) => void;
}): Router {
  const { db, ai, requireAuth } = params;
  const router = Router();

  router.get(
    '/schema-version',
    asyncHandler(async (_req, res) => {
      res.json({
        contractVersion: 'v1.0.0',
        roomSchemaVersion: 1,
        serverSchemaVersion: await db.getSchemaVersion(),
        entities: ['reports', 'incidents', 'inspections', 'notifications', 'audit_logs'],
        conflictPolicy: 'server-authoritative-updatedAt',
        capabilities: ['idempotency_keys', 'conflict_detection', 'withdrawal_tombstones', 'evidence_upload_refs'],
        syncMode: 'ready_for_mobile_client',
      });
    })
  );

  router.get(
    '/pull',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const since = String(req.query.since ?? '').trim();
      const deviceId = String(req.query.deviceId ?? '').trim();
      if (!isValidIsoTimestamp(since)) {
        res.status(400).json({ error: 'Invalid "since" cursor. Provide an ISO-8601 UTC timestamp.' });
        return;
      }

      const actor = req.user!;
      const pulledAt = new Date().toISOString();
      const [allReports, allIncidents, allNotifications, deletedRecords] = await Promise.all([
        db.listReports(),
        db.listIncidents(),
        db.listNotificationsForUser(actor.id),
        db.listDeletedReportsSince(since),
      ]);
      const reports = (await ai.scopeReportsForActor(actor, allReports)).filter((r) => !since || r.updatedAt > since);
      const incidents = ai
        .scopeIncidentsForActor(actor, allIncidents)
        .filter((i) => !since || i.updatedAt > since);
      const notifications = allNotifications.filter((n) => !since || n.createdAt > since);
      const deletedReportIds = deletedRecords
        .filter((d) => !since || d.deletedAt > since)
        .filter((d) => actor.role !== 'citizen' || d.ownerId === actor.id)
        .map((d) => d.entityId);

      if (deviceId.length >= 3 && deviceId.length <= 100) {
        await db.updateSyncCheckpoint(deviceId, actor.id, pulledAt, 'pull');
      }

      res.json({
        contractVersion: 'v1.0.0',
        pulledAt,
        nextCursor: pulledAt,
        reports,
        incidents,
        notifications,
        deletedReportIds,
      });
    })
  );

  router.post(
    '/push',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = req.user!;
      const parsed = AndroidSyncPushSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid Android sync push batch.', details: parsed.error.flatten() });
        return;
      }

      const { deviceId, idempotencyKey, reports: incomingReports, withdrawnIds } = parsed.data;
      if (idempotencyKey) {
        const cached = await db.getIdempotentSyncResponse(idempotencyKey, actor.id);
        if (cached) {
          res.json({ ...cached, replayed: true });
          return;
        }
      }

      const now = new Date().toISOString();
      const acceptedIds: string[] = [];
      const withdrawnAcceptedIds: string[] = [];
      const conflicts: Array<{
        id: string;
        reason: 'server_newer';
        serverUpdatedAt: string;
        clientUpdatedAt: string;
        serverStatus: string;
      }> = [];
      const rejected: Array<{ id: string; reason: string }> = [];

      await db.withTransaction(async () => {
        for (const incoming of incomingReports) {
          if (incoming.pinCode && !isValidPinCode(incoming.pinCode)) {
            rejected.push({ id: incoming.id, reason: 'invalid_pin_code' });
            continue;
          }

          const existing = await db.getReportById(incoming.id);
          if (existing && existing.citizenId !== actor.id && actor.role !== 'admin') {
            rejected.push({ id: incoming.id, reason: 'forbidden_ownership' });
            await db.insertAuditLog({
              id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
              action: 'RBAC_ACCESS_DENIED',
              module: 'sync',
              recordId: incoming.id,
              userId: actor.id,
              userEmail: actor.email,
              userRole: actor.role,
              details: `Denied sync push overwrite of report ${incoming.id} owned by another user (device ${deviceId})`,
              timestamp: now,
            });
            continue;
          }

          if (
            existing &&
            incoming.clientUpdatedAt &&
            isValidIsoTimestamp(incoming.clientUpdatedAt) &&
            Date.parse(existing.updatedAt) > Date.parse(incoming.clientUpdatedAt)
          ) {
            conflicts.push({
              id: incoming.id,
              reason: 'server_newer',
              serverUpdatedAt: existing.updatedAt,
              clientUpdatedAt: incoming.clientUpdatedAt,
              serverStatus: existing.status,
            });
            continue;
          }

          // Preserve original submitter ownership when an admin syncs an existing report
          const images = incoming.images ?? existing?.images ?? [];
          const report: Report = {
            id: incoming.id,
            title: incoming.title,
            description: incoming.description,
            category: incoming.category as ReportCategory,
            subcategory: existing?.subcategory ?? null,
            locationName: incoming.locationName,
            latitude: incoming.latitude,
            longitude: incoming.longitude,
            citizenId: existing ? existing.citizenId : actor.id,
            citizenName: existing ? existing.citizenName : actor.name,
            citizenEmail: existing ? existing.citizenEmail : actor.email,
            status: existing?.status ?? 'analyzed',
            urgency: incoming.urgency as UrgencyLevel,
            incidentId: existing?.incidentId ?? null,
            images,
            stateId: existing?.stateId ?? null,
            districtId: existing?.districtId ?? null,
            subDistrictId: existing?.subDistrictId ?? null,
            blockId: existing?.blockId ?? null,
            localityId: existing?.localityId ?? null,
            pinCode: incoming.pinCode ?? existing?.pinCode ?? null,
            locationSource: incoming.locationSource,
            locationAccuracyMeters: existing?.locationAccuracyMeters ?? null,
            address: existing?.address ?? null,
            landmark: existing?.landmark ?? null,
            geographicConfidence:
              incoming.locationSource === 'gps'
                ? 0.94
                : incoming.locationSource === 'manual_map'
                  ? 0.88
                  : 0.72,
            evidenceConfidence: images.length > 0 ? 0.92 : 0.78,
            dataIntegrityStatus:
              incoming.locationSource === 'gps' || incoming.locationSource === 'manual_map'
                ? 'verified'
                : 'partial',
            createdAt: existing?.createdAt ?? incoming.createdAt ?? now,
            updatedAt: now,
          };
          await db.upsertReport(report);
          if (!existing) {
            const mapping = await db.getDepartmentCategoryMapping(report.category);
            if (mapping) {
              await db.upsertReportDepartmentAttribution({
                reportId: report.id,
                departmentId: mapping.departmentId,
                source: 'category_mapping',
                createdAt: now,
                updatedAt: now,
              });
            }
            await db.recordLifecycleEvent({
              entityType: 'report',
              entityId: report.id,
              eventType: 'report_submitted',
              fromStatus: null,
              toStatus: report.status,
              departmentId: mapping?.departmentId ?? null,
              actorId: actor.id,
              actorRole: actor.role,
              isHuman: false,
              eventAt: now,
              metadata: { source: 'android_sync' },
            });
          }
          const analysis = ai.analyzeReport(report, await db.listReports());
          await db.saveAnalysis(analysis);
          acceptedIds.push(report.id);
        }

        for (const wid of withdrawnIds) {
          const existing = await db.getReportById(wid);
          if (!existing) {
            continue;
          }
          if (existing.citizenId !== actor.id && actor.role !== 'admin') {
            rejected.push({ id: wid, reason: 'forbidden_withdrawal' });
            await db.insertAuditLog({
              id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
              action: 'RBAC_ACCESS_DENIED',
              module: 'sync',
              recordId: wid,
              userId: actor.id,
              userEmail: actor.email,
              userRole: actor.role,
              details: `Denied sync withdrawal of report ${wid} by non-owner (device ${deviceId})`,
              timestamp: now,
            });
            continue;
          }
          if (existing.status === 'resolved' || existing.status === 'closed') {
            rejected.push({ id: wid, reason: 'cannot_withdraw_closed' });
            continue;
          }
          await db.deleteReportById(wid);
          withdrawnAcceptedIds.push(wid);
        }

        await db.updateSyncCheckpoint(deviceId, actor.id, now, 'push');
        if (acceptedIds.length > 0 || withdrawnAcceptedIds.length > 0) {
          await db.recordAndroidSyncActivity(acceptedIds.length, now);
        }

        await db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action: 'ANDROID_SYNC_PUSH',
          module: 'sync',
          recordId: deviceId,
          userId: actor.id,
          userEmail: actor.email,
          userRole: actor.role,
          details: `Device ${deviceId}: accepted=${acceptedIds.length}, withdrawn=${withdrawnAcceptedIds.length}, conflicts=${conflicts.length}, rejected=${rejected.length}`,
          timestamp: now,
        });

        if (idempotencyKey) {
          await db.saveIdempotentSyncResponse(
            idempotencyKey,
            actor.id,
            deviceId,
            {
              contractVersion: 'v1.0.0',
              syncedAt: now,
              acceptedIds,
              withdrawnAcceptedIds,
              conflicts,
              rejected,
            },
            now
          );
        }
      });

      res.json({
        contractVersion: 'v1.0.0',
        syncedAt: now,
        acceptedIds,
        withdrawnAcceptedIds,
        conflicts,
        rejected,
        replayed: false,
      });
    })
  );

  return router;
}
