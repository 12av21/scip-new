import { apiRequest } from './api';
import type {
  AiConversation,
  AiMessage,
  CitizenResponseDraft,
  ConversationalAnswer,
  OfficialResponse,
  OfficerAssistantSummary,
} from '../types';

export function conversationPath(id: string): string {
  return `/assistant/conversations/${encodeURIComponent(id)}`;
}

export function conversationMessagesPath(id: string): string {
  return `${conversationPath(id)}/messages`;
}

export function reportAssistantPath(reportId: string, suffix: string): string {
  return `/assistant/reports/${encodeURIComponent(reportId)}${suffix}`;
}

export function buildSendMessageBody(message: string, reportId?: string): { message: string; reportId?: string } {
  const trimmed = message.trim();
  return reportId?.trim() ? { message: trimmed, reportId: reportId.trim() } : { message: trimmed };
}

/** Tolerant metadata parsing; malformed metadata degrades to empty, never invented content. */
export function sanitizeMetadata(raw: unknown): AiMessage['metadata'] {
  if (!raw || typeof raw !== 'object') return {};
  const m = raw as Record<string, unknown>;
  const strList = (v: unknown): string[] | undefined =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined;
  return {
    intent: typeof m.intent === 'string' ? m.intent : undefined,
    reportReferences: strList(m.reportReferences),
    evidenceReferences: strList(m.evidenceReferences),
    uncertaintyNotes: strList(m.uncertaintyNotes),
    suggestedActions: strList(m.suggestedActions),
    suggestedQuestions: strList(m.suggestedQuestions),
    directAnswer: typeof m.directAnswer === 'string' ? m.directAnswer : undefined,
    modelUsed: typeof m.modelUsed === 'string' ? m.modelUsed : undefined,
    isLocalFallback: typeof m.isLocalFallback === 'boolean' ? m.isLocalFallback : undefined,
    accessDenied: m.accessDenied === true,
    blockedInjection: m.blockedInjection === true,
    groundedData: m.groundedData && typeof m.groundedData === 'object' ? (m.groundedData as Record<string, unknown>) : undefined,
  };
}

export async function listConversations(): Promise<AiConversation[]> {
  const data = await apiRequest<{ conversations: AiConversation[] }>('/assistant/conversations');
  return data.conversations;
}

export async function createConversation(title?: string): Promise<AiConversation> {
  const data = await apiRequest<{ conversation: AiConversation }>('/assistant/conversations', {
    method: 'POST',
    body: JSON.stringify(title ? { title } : {}),
  });
  return data.conversation;
}

export async function getConversation(id: string): Promise<{ conversation: AiConversation; messages: AiMessage[] }> {
  const data = await apiRequest<{ conversation: AiConversation; messages: AiMessage[] }>(conversationPath(id));
  return {
    conversation: data.conversation,
    messages: (data.messages ?? []).map((m) => ({ ...m, metadata: sanitizeMetadata(m.metadata) })),
  };
}

export async function sendMessage(
  conversationId: string,
  message: string,
  reportId?: string
): Promise<{ userMessage: AiMessage; assistantMessage: AiMessage; answer: ConversationalAnswer }> {
  const data = await apiRequest<{
    userMessage: AiMessage;
    assistantMessage: AiMessage;
    answer: ConversationalAnswer;
  }>(conversationMessagesPath(conversationId), {
    method: 'POST',
    body: JSON.stringify(buildSendMessageBody(message, reportId)),
  });
  return {
    userMessage: data.userMessage,
    assistantMessage: { ...data.assistantMessage, metadata: sanitizeMetadata(data.assistantMessage.metadata) },
    answer: data.answer,
  };
}

export async function getSuggestedQuestions(): Promise<string[]> {
  const data = await apiRequest<{ questions: string[] }>('/assistant/suggested-questions');
  return Array.isArray(data.questions) ? data.questions : [];
}

export async function getOfficerSummary(reportId: string): Promise<OfficerAssistantSummary> {
  const data = await apiRequest<{ summary: OfficerAssistantSummary }>(reportAssistantPath(reportId, '/assistant-summary'));
  return data.summary;
}

export async function listOfficialResponses(reportId: string): Promise<OfficialResponse[]> {
  const data = await apiRequest<{ responses: OfficialResponse[] }>(reportAssistantPath(reportId, '/responses'));
  return data.responses;
}

export async function listResponseDrafts(reportId: string): Promise<CitizenResponseDraft[]> {
  const data = await apiRequest<{ drafts: CitizenResponseDraft[] }>(reportAssistantPath(reportId, '/response-drafts'));
  return data.drafts;
}

export async function createResponseDraft(reportId: string, content?: string): Promise<CitizenResponseDraft> {
  const data = await apiRequest<{ draft: CitizenResponseDraft }>(reportAssistantPath(reportId, '/response-drafts'), {
    method: 'POST',
    body: JSON.stringify(content ? { content } : {}),
  });
  return data.draft;
}

export async function editResponseDraft(draftId: string, content: string): Promise<CitizenResponseDraft> {
  const data = await apiRequest<{ draft: CitizenResponseDraft }>(`/assistant/response-drafts/${encodeURIComponent(draftId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ content }),
  });
  return data.draft;
}

export async function submitResponseDraft(draftId: string): Promise<CitizenResponseDraft> {
  const data = await apiRequest<{ draft: CitizenResponseDraft }>(`/assistant/response-drafts/${encodeURIComponent(draftId)}/submit`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
  return data.draft;
}

export async function approveResponseDraft(draftId: string, reviewNotes?: string): Promise<{ officialResponse: OfficialResponse; draft: CitizenResponseDraft }> {
  return apiRequest(`/assistant/response-drafts/${encodeURIComponent(draftId)}/approve`, {
    method: 'POST',
    body: JSON.stringify(reviewNotes ? { reviewNotes } : {}),
  });
}

export async function rejectResponseDraft(draftId: string, reviewNotes: string): Promise<CitizenResponseDraft> {
  const data = await apiRequest<{ draft: CitizenResponseDraft }>(`/assistant/response-drafts/${encodeURIComponent(draftId)}/reject`, {
    method: 'POST',
    body: JSON.stringify({ reviewNotes }),
  });
  return data.draft;
}
