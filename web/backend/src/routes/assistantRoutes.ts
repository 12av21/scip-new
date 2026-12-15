import crypto from 'node:crypto';
import { Router, type RequestHandler, type Response } from 'express';
import { ConversationalAiService } from '../ai/conversationalAiService.js';
import type { ScipIntelligenceService } from '../ai/intelligenceService.js';
import type { ScipStore } from '../db/store.js';
import type { Report, UserRole } from '../models/types.js';
import { asyncHandler, type AuthenticatedRequest } from '../security/auth.js';
import {
  AskSchema,
  CreateConversationSchema,
  CreateDraftSchema,
  formatZodError,
  IdParamSchema,
  maskEmail,
  PatchDraftSchema,
  RejectDraftSchema,
  ReportIdParamSchema,
  ReviewDraftSchema,
  SendMessageSchema,
} from '../validation/schemas.js';

const STAFF_ROLES: UserRole[] = ['officer', 'dept_officer', 'analyst', 'authority', 'admin'];
const DRAFT_ROLES: UserRole[] = ['officer', 'dept_officer', 'authority', 'admin'];
const APPROVE_ROLES: UserRole[] = ['dept_officer', 'authority', 'admin'];

async function audit(
  db: ScipStore,
  actor: { id: string; email: string; role: UserRole },
  action: string,
  module: string,
  recordId: string | null,
  details: string
): Promise<void> {
  await db.insertAuditLog({
    id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
    action,
    module,
    recordId,
    userId: actor.id,
    userEmail: maskEmail(actor.email),
    userRole: actor.role,
    details: details.slice(0, 500),
    timestamp: new Date().toISOString(),
  });
}

function messageToWire(m: { id: string; conversationId: string; role: string; content: string; createdAt: string; metadataJson?: string }) {
  let metadata: Record<string, unknown> = {};
  if (m.metadataJson) {
    try {
      metadata = JSON.parse(m.metadataJson) as Record<string, unknown>;
    } catch {
      metadata = {};
    }
  }
  return {
    id: m.id,
    conversationId: m.conversationId,
    role: m.role,
    content: m.content,
    metadata,
    createdAt: m.createdAt,
  };
}

export function createAssistantRoutes(params: {
  db: ScipStore;
  ai: ScipIntelligenceService;
  requireRole: (...roles: UserRole[]) => RequestHandler;
  service?: ConversationalAiService;
}): Router {
  const { db, ai, requireRole } = params;
  const service = params.service ?? new ConversationalAiService(db, ai);
  const router = Router();

  async function loadReportOr403(req: AuthenticatedRequest, res: Response, reportId: string): Promise<Report | null> {
    const actor = req.user!;
    const report = await db.getReportById(reportId);
    if (!report) {
      res.status(404).json({ error: 'Report not found.' });
      return null;
    }
    if (!(await service.canAccessReport(actor, report))) {
      await audit(db, actor, 'RBAC_ACCESS_DENIED', 'security', report.id, `Denied assistant access to report ${report.id} outside scope (${actor.role})`);
      res.status(403).json({ error: 'Report is outside your authorized scope.' });
      return null;
    }
    return report;
  }

  async function loadDraft(req: AuthenticatedRequest, res: Response, draftId: string) {
    const actor = req.user!;
    const draft = await db.getCitizenResponseDraft(draftId);
    if (!draft) {
      res.status(404).json({ error: 'Response draft not found.' });
      return null;
    }
    const report = await db.getReportById(draft.reportId);
    if (!report || !(await service.canActOnReport(actor, report))) {
      await audit(db, actor, 'RBAC_ACCESS_DENIED', 'security', draft.id, `Denied draft access ${draft.id} outside scope (${actor.role})`);
      res.status(403).json({ error: 'Draft is outside your authorized scope.' });
      return null;
    }
    return { draft, report };
  }

  router.get(
    '/suggested-questions',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      res.json({ questions: await service.suggestedQuestionsFor(req.user!) });
    })
  );

  router.post(
    '/conversations',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsed = CreateConversationSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid conversation title.', details: formatZodError(parsed.error) });
        return;
      }
      const title = parsed.data.title ?? 'New conversation';
      const conversation = await db.createAiConversation(req.user!.id, title);
      res.status(201).json({ conversation });
    })
  );

  router.get(
    '/conversations',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      res.json({ conversations: await db.listAiConversations(req.user!.id) });
    })
  );

  router.get(
    '/conversations/:id',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsedParam = IdParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid conversation ID.' });
        return;
      }
      const conversation = await db.getAiConversation(parsedParam.data.id);
      if (!conversation || conversation.userId !== req.user!.id) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }
      const messages = (await db.getAiMessages(conversation.id)).map(messageToWire);
      res.json({ conversation, messages });
    })
  );

  router.delete(
    '/conversations/:id',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsedParam = IdParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid conversation ID.' });
        return;
      }
      const conversation = await db.getAiConversation(parsedParam.data.id);
      if (!conversation || conversation.userId !== req.user!.id) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }
      await db.deleteAiConversation(conversation.id);
      res.json({ ok: true });
    })
  );

  router.post(
    '/conversations/:id/messages',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsedParam = IdParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid conversation ID.' });
        return;
      }
      const actor = req.user!;
      const conversation = await db.getAiConversation(parsedParam.data.id);
      if (!conversation || conversation.userId !== actor.id) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }
      const parsed = SendMessageSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid message payload.', details: formatZodError(parsed.error) });
        return;
      }
      const answer = await service.answer({
        actor,
        message: parsed.data.message,
        reportId: parsed.data.reportId,
        conversationId: conversation.id,
      });
      const nowMeta = {
        intent: answer.intent,
        reportReferences: answer.reportReferences,
        evidenceReferences: answer.evidence,
        uncertaintyNotes: answer.uncertaintyNotes,
        suggestedActions: answer.suggestedActions,
        suggestedQuestions: answer.suggestedQuestions,
        groundedData: answer.groundedData,
        modelUsed: answer.modelUsed,
        isLocalFallback: answer.isLocalFallback,
        accessDenied: answer.accessDenied,
        blockedInjection: answer.blockedInjection,
        directAnswer: answer.directAnswer,
      };
      const { userMessage, assistantRow } = await db.withTransaction(async () => {
        const uMsg = await db.addAiMessage(conversation.id, 'user', parsed.data.message, {});
        const aMsg = await db.addAiMessage(conversation.id, 'assistant', answer.directAnswer, nowMeta);
        await audit(
          db,
          actor,
          'AI_QUERY',
          'assistant',
          conversation.id,
          `Assistant intent=${answer.intent} denied=${answer.accessDenied} injection=${answer.blockedInjection}: ${parsed.data.message.slice(0, 80)}`
        );
        return { userMessage: uMsg, assistantRow: aMsg };
      });
      res.status(201).json({
        userMessage: messageToWire(userMessage),
        assistantMessage: messageToWire(assistantRow),
        answer,
      });
    })
  );

  router.post(
    '/ask',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = req.user!;
      const parsed = AskSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid ask payload.', details: formatZodError(parsed.error) });
        return;
      }
      if (parsed.data.conversationId) {
        const conversation = await db.getAiConversation(parsed.data.conversationId);
        if (!conversation || conversation.userId !== actor.id) {
          res.status(404).json({ error: 'Conversation not found.' });
          return;
        }
      }
      const answer = await service.answer({
        actor,
        message: parsed.data.message,
        reportId: parsed.data.reportId,
        conversationId: parsed.data.conversationId,
      });
      await audit(
        db,
        actor,
        'AI_QUERY',
        'assistant',
        parsed.data.conversationId ?? null,
        `Stateless assistant intent=${answer.intent}: ${parsed.data.message.slice(0, 80)}`
      );
      res.json({ answer });
    })
  );

  router.get(
    '/reports/:reportId/assistant-summary',
    requireRole(...STAFF_ROLES),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsedParam = ReportIdParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid report ID.' });
        return;
      }
      const report = await loadReportOr403(req, res, parsedParam.data.reportId);
      if (!report) return;
      const summary = await service.buildOfficerSummary(req.user!, report);
      res.json({ summary });
    })
  );

  router.get(
    '/reports/:reportId/responses',
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsedParam = ReportIdParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid report ID.' });
        return;
      }
      const actor = req.user!;
      const report = await db.getReportById(parsedParam.data.reportId);
      if (!report) {
        res.status(404).json({ error: 'Report not found.' });
        return;
      }
      if (actor.role === 'citizen') {
        if (report.citizenId !== actor.id) {
          await audit(db, actor, 'RBAC_ACCESS_DENIED', 'security', report.id, `Denied citizen responses for another citizen's report ${report.id}`);
          res.status(403).json({ error: 'You may only view responses to your own reports.' });
          return;
        }
        const visible = (await db.listOfficialResponses(report.id))
          .filter((r) => r.visibleToCitizen)
          .map((r) => ({ id: r.id, reportId: r.reportId, content: r.content, approvedBy: r.approvedBy, approvedAt: r.approvedAt }));
        res.json({ responses: visible });
        return;
      }
      if (!STAFF_ROLES.includes(actor.role) || !(await service.canAccessReport(actor, report))) {
        await audit(db, actor, 'RBAC_ACCESS_DENIED', 'security', report.id, `Denied responses list for ${report.id} (${actor.role})`);
        res.status(403).json({ error: 'Report is outside your authorized scope.' });
        return;
      }
      res.json({ responses: await db.listOfficialResponses(report.id) });
    })
  );

  router.get(
    '/reports/:reportId/response-drafts',
    requireRole(...STAFF_ROLES),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsedParam = ReportIdParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid report ID.' });
        return;
      }
      const actor = req.user!;
      const report = await db.getReportById(parsedParam.data.reportId);
      if (!report) {
        res.status(404).json({ error: 'Report not found.' });
        return;
      }
      if (!(await service.canAccessReport(actor, report)) && !(await service.canActOnReport(actor, report))) {
        await audit(db, actor, 'RBAC_ACCESS_DENIED', 'security', report.id, `Denied drafts list for ${report.id} (${actor.role})`);
        res.status(403).json({ error: 'Report is outside your authorized scope.' });
        return;
      }
      res.json({ drafts: await db.listCitizenResponseDrafts(report.id) });
    })
  );

  router.post(
    '/reports/:reportId/response-drafts',
    requireRole(...DRAFT_ROLES),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsedParam = ReportIdParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid report ID.' });
        return;
      }
      const actor = req.user!;
      const report = await db.getReportById(parsedParam.data.reportId);
      if (!report) {
        res.status(404).json({ error: 'Report not found.' });
        return;
      }
      if (!(await service.canActOnReport(actor, report))) {
        await audit(db, actor, 'RBAC_ACCESS_DENIED', 'security', report.id, `Denied draft creation for ${report.id} (${actor.role})`);
        res.status(403).json({ error: 'You may only draft responses for reports in your jurisdiction.' });
        return;
      }
      const parsed = CreateDraftSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid draft payload.', details: formatZodError(parsed.error) });
        return;
      }
      const aiGenerated = !parsed.data.content;
      const content = parsed.data.content ?? (await service.buildCitizenResponseDraft(report));
      const draft = await db.withTransaction(async () => {
        const created = await db.createCitizenResponseDraft({
          reportId: report.id,
          draftedBy: actor.id,
          content,
          aiGenerated,
          aiMetadata: aiGenerated
            ? { modelUsed: 'scip-deterministic-conversational-v1', generatedAt: new Date().toISOString(), requiresApproval: true }
            : undefined,
        });
        await audit(db, actor, 'CITIZEN_RESPONSE_DRAFT_CREATED', 'assistant', created.id, `Draft ${created.id} for ${report.id} aiGenerated=${aiGenerated}`);
        return created;
      });
      res.status(201).json({ draft });
    })
  );

  router.patch(
    '/response-drafts/:id',
    requireRole(...DRAFT_ROLES),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsedParam = IdParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid draft ID.' });
        return;
      }
      const loaded = await loadDraft(req, res, parsedParam.data.id);
      if (!loaded) return;
      const { draft } = loaded;
      if (draft.status !== 'draft') {
        res.status(409).json({ error: `Only drafts in 'draft' status can be edited (current: ${draft.status}).` });
        return;
      }
      const parsed = PatchDraftSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid draft edit payload.', details: formatZodError(parsed.error) });
        return;
      }
      await db.withTransaction(async () => {
        await db.updateCitizenResponseDraft(draft.id, { content: parsed.data.content });
        await audit(db, req.user!, 'CITIZEN_RESPONSE_DRAFT_EDITED', 'assistant', draft.id, `Edited draft ${draft.id}`);
      });
      const updated = await db.getCitizenResponseDraft(draft.id);
      res.json({ draft: updated });
    })
  );

  router.post(
    '/response-drafts/:id/submit',
    requireRole(...DRAFT_ROLES),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsedParam = IdParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid draft ID.' });
        return;
      }
      const loaded = await loadDraft(req, res, parsedParam.data.id);
      if (!loaded) return;
      const { draft } = loaded;
      if (draft.status !== 'draft') {
        res.status(409).json({ error: `Only drafts in 'draft' status can be submitted (current: ${draft.status}).` });
        return;
      }
      await db.withTransaction(async () => {
        await db.updateCitizenResponseDraft(draft.id, { status: 'submitted_for_approval', submittedAt: new Date().toISOString() });
        await audit(db, req.user!, 'CITIZEN_RESPONSE_SUBMITTED', 'assistant', draft.id, `Submitted draft ${draft.id} for approval`);
      });
      res.json({ draft: await db.getCitizenResponseDraft(draft.id) });
    })
  );

  router.post(
    '/response-drafts/:id/approve',
    requireRole(...APPROVE_ROLES),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsedParam = IdParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid draft ID.' });
        return;
      }
      const actor = req.user!;
      const loaded = await loadDraft(req, res, parsedParam.data.id);
      if (!loaded) return;
      const { draft, report } = loaded;
      if (draft.status !== 'submitted_for_approval' && draft.status !== 'draft') {
        res.status(409).json({ error: `Draft cannot be approved from status '${draft.status}'.` });
        return;
      }
      if (draft.draftedBy === actor.id && actor.role !== 'admin') {
        await audit(db, actor, 'RBAC_ACCESS_DENIED', 'security', draft.id, 'Drafter cannot approve own draft');
        res.status(403).json({ error: 'The drafter cannot approve their own response. A department reviewer must approve it.' });
        return;
      }
      const parsed = ReviewDraftSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid approval payload.', details: formatZodError(parsed.error) });
        return;
      }
      const now = new Date().toISOString();
      const official = await db.withTransaction(async () => {
        const created = await db.createOfficialResponse({
          reportId: draft.reportId,
          draftId: draft.id,
          content: draft.content,
          approvedBy: actor.id,
          visibleToCitizen: true,
        });
        await db.updateCitizenResponseDraft(draft.id, {
          status: 'approved',
          reviewedBy: actor.id,
          reviewedAt: now,
          reviewNotes: parsed.data.reviewNotes,
        });
        await db.upsertNotification({
          id: `NOTIF-${Date.now()}-${crypto.randomInt(100, 999)}`,
          userId: report.citizenId,
          eventType: 'official_response_approved',
          title: `Official response for ${report.id}`,
          message: 'An officer-approved response to your report is now available in SCIP.',
          priority: 'medium',
          read: false,
          relatedEntityId: report.id,
          relatedEntityType: 'report',
          createdAt: now,
        });
        const attr = await db.getReportDepartmentAttribution(report.id);
        await db.recordLifecycleEvent({
          entityType: 'report',
          entityId: report.id,
          eventType: 'citizen_response_approved',
          fromStatus: report.status,
          toStatus: report.status,
          departmentId: attr?.departmentId ?? null,
          actorId: actor.id,
          actorRole: actor.role,
          isHuman: true,
          eventAt: now,
          metadata: { draftId: draft.id, officialResponseId: created.id },
        });
        await audit(db, actor, 'CITIZEN_RESPONSE_APPROVED', 'assistant', created.id, `Approved draft ${draft.id} -> official response ${created.id} for ${report.id}`);
        return created;
      });
      res.status(201).json({ officialResponse: official, draft: await db.getCitizenResponseDraft(draft.id) });
    })
  );

  router.post(
    '/response-drafts/:id/reject',
    requireRole(...APPROVE_ROLES),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsedParam = IdParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid draft ID.' });
        return;
      }
      const actor = req.user!;
      const loaded = await loadDraft(req, res, parsedParam.data.id);
      if (!loaded) return;
      const { draft, report } = loaded;
      if (draft.status === 'approved' || draft.status === 'rejected') {
        res.status(409).json({ error: `Draft cannot be rejected from status '${draft.status}'.` });
        return;
      }
      const parsed = RejectDraftSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Rejection requires review notes (at least 5 characters).', details: formatZodError(parsed.error) });
        return;
      }
      const now = new Date().toISOString();
      await db.withTransaction(async () => {
        await db.updateCitizenResponseDraft(draft.id, {
          status: 'rejected',
          reviewedBy: actor.id,
          reviewedAt: now,
          reviewNotes: parsed.data.reviewNotes,
        });
        await db.upsertNotification({
          id: `NOTIF-${Date.now()}-${crypto.randomInt(100, 999)}`,
          userId: draft.draftedBy,
          eventType: 'citizen_response_rejected',
          title: `Citizen response draft rejected for ${report.id}`,
          message: `Your draft was rejected: ${parsed.data.reviewNotes.slice(0, 200)}`,
          priority: 'medium',
          read: false,
          relatedEntityId: report.id,
          relatedEntityType: 'report',
          createdAt: now,
        });
        await audit(db, actor, 'CITIZEN_RESPONSE_REJECTED', 'assistant', draft.id, `Rejected draft ${draft.id}: ${parsed.data.reviewNotes.slice(0, 120)}`);
      });
      res.json({ draft: await db.getCitizenResponseDraft(draft.id) });
    })
  );

  return router;
}
