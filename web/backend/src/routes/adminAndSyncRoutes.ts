import crypto from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import { isValidPinCode } from '../ai/indiaCivicIntelligence.js';
import type { ScipIntelligenceService } from '../ai/intelligenceService.js';
import type { ScipStore } from '../db/store.js';
import type { Report, ReportCategory, UrgencyLevel, User, UserRole } from '../models/types.js';
import { asyncHandler, type AuthenticatedRequest, hashPassword } from '../security/auth.js';
import {
  AndroidSyncPushSchema,
  assessLocationEvidence,
  AuditLogsQuerySchema,
  CreateDeptSchema,
  CreateUserSchema,
  formatZodError,
  IdParamSchema,
  isValidIsoTimestamp,
  maskEmail,
  SyncPullQuerySchema,
  ToggleDataSourceSchema,
  UpdateSettingsSchema,
  UpdateUserSchema,
} from '../validation/schemas.js';

export function createAdminRoutes(params: {
  db: ScipStore;
  requireRole: (...roles: UserRole[]) => RequestHandler;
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
        res.status(400).json({ error: 'Invalid operator user payload.', details: formatZodError(parsed.error) });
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
        emailVerified: false,
        phoneVerified: false,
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
          userEmail: maskEmail(req.user!.email),
          userRole: 'admin',
          details: `Created user ${maskEmail(user.email)} with role ${user.role}`,
          timestamp: now,
        });
      });

      res.status(201).json({ user });
    })
  );

  router.patch(
    '/users/:id',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsedParam = IdParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid user ID format.' });
        return;
      }
      const target = await db.getUserById(parsedParam.data.id);
      if (!target) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      const parsed = UpdateUserSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid user update payload.', details: formatZodError(parsed.error) });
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
          userEmail: maskEmail(req.user!.email),
          userRole: 'admin',
          details: `Updated ${maskEmail(updated.email)}: role=${updated.role}, status=${updated.status}${parsed.data.password ? ' (password rotated, sessions revoked)' : ''}`,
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
        res.status(400).json({ error: 'Invalid department payload.', details: formatZodError(parsed.error) });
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
          userEmail: maskEmail(req.user!.email),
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
      const parsedParam = IdParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid data source ID format.' });
        return;
      }
      const parsedBody = ToggleDataSourceSchema.safeParse(req.body);
      if (!parsedBody.success) {
        res.status(400).json({ error: 'Status must be active or paused.', details: formatZodError(parsedBody.error) });
        return;
      }
      const existing = (await db.listDataSources()).find((s) => s.id === parsedParam.data.id);
      if (!existing) {
        res.status(404).json({ error: 'Data source not found.' });
        return;
      }
      await db.withTransaction(async () => {
        await db.toggleDataSource(existing.id, parsedBody.data.status);
        await db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action: 'DATA_SOURCE_TOGGLED',
          module: 'admin',
          recordId: existing.id,
          userId: req.user!.id,
          userEmail: maskEmail(req.user!.email),
          userRole: 'admin',
          details: `Set data source ${existing.id} status -> ${parsedBody.data.status}`,
          timestamp: new Date().toISOString(),
        });
      });
      res.json({ dataSources: await db.listDataSources() });
    })
  );

  router.get(
    '/audit-logs',
    asyncHandler(async (req, res) => {
      const parsedQuery = AuditLogsQuerySchema.safeParse(req.query);
      if (!parsedQuery.success) {
        res.status(400).json({ error: 'Invalid audit logs query parameters.', details: formatZodError(parsedQuery.error) });
        return;
      }
      const limit = parsedQuery.data.limit ?? 100;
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
        res.status(400).json({ error: 'Invalid settings update.', details: formatZodError(parsed.error) });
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
          userEmail: maskEmail(req.user!.email),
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
  requireAuth: RequestHandler;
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
      const parsedQuery = SyncPullQuerySchema.safeParse(req.query);
      if (!parsedQuery.success) {
        res.status(400).json({ error: 'Invalid sync pull parameters.', details: formatZodError(parsedQuery.error) });
        return;
      }
      const since = parsedQuery.data.since ?? '';
      const deviceId = parsedQuery.data.deviceId ?? '';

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
        res.status(400).json({ error: 'Invalid Android sync push batch.', details: formatZodError(parsed.error) });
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

          const coordAssessment = assessLocationEvidence({
            latitude: incoming.latitude,
            longitude: incoming.longitude,
            locationSource: incoming.locationSource,
            accuracyMeters: incoming.locationAccuracyMeters,
          });
          if (!coordAssessment.valid) {
            rejected.push({ id: incoming.id, reason: 'invalid_coordinates' });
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
              userEmail: maskEmail(actor.email),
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
            locationAccuracyMeters: incoming.locationAccuracyMeters ?? existing?.locationAccuracyMeters ?? null,
            address: incoming.address ?? existing?.address ?? null,
            landmark: incoming.landmark ?? existing?.landmark ?? null,
            geographicConfidence: coordAssessment.geographicConfidence,
            evidenceConfidence: images.length > 0 ? 0.92 : 0.78,
            dataIntegrityStatus: coordAssessment.dataIntegrityStatus,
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
              userEmail: maskEmail(actor.email),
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
          userEmail: maskEmail(actor.email),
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
