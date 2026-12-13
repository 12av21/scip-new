import { describe, expect, it } from 'vitest';
import {
  buildSendMessageBody,
  conversationMessagesPath,
  conversationPath,
  reportAssistantPath,
  sanitizeMetadata,
} from '../src/lib/assistantApi';

describe('assistantApi path builders', () => {
  it('encodes conversation and report ids', () => {
    expect(conversationPath('CONV 1')).toBe('/assistant/conversations/CONV%201');
    expect(conversationMessagesPath('CONV/1')).toBe('/assistant/conversations/CONV%2F1/messages');
    expect(reportAssistantPath('REP-2026-001', '/responses')).toBe('/assistant/reports/REP-2026-001/responses');
    expect(reportAssistantPath('REP 1', '/assistant-summary')).toBe('/assistant/reports/REP%201/assistant-summary');
  });
});

describe('assistantApi message body', () => {
  it('trims message and omits empty reportId', () => {
    expect(buildSendMessageBody('  hello  ')).toEqual({ message: 'hello' });
    expect(buildSendMessageBody(' hello ', '  ')).toEqual({ message: 'hello' });
    expect(buildSendMessageBody('hello', ' REP-2026-001 ')).toEqual({ message: 'hello', reportId: 'REP-2026-001' });
  });
});

describe('assistantApi metadata sanitization', () => {
  it('keeps valid structured fields and drops malformed ones', () => {
    const meta = sanitizeMetadata({
      intent: 'report_status',
      reportReferences: ['REP-2026-001', 42],
      evidenceReferences: ['status=assigned'],
      uncertaintyNotes: 'not-an-array',
      accessDenied: true,
      blockedInjection: 'yes',
      modelUsed: 'scip-deterministic-conversational-v1',
      isLocalFallback: true,
    });
    expect(meta.intent).toBe('report_status');
    expect(meta.reportReferences).toEqual(['REP-2026-001']);
    expect(meta.evidenceReferences).toEqual(['status=assigned']);
    expect(meta.uncertaintyNotes).toBeUndefined();
    expect(meta.accessDenied).toBe(true);
    expect(meta.blockedInjection).toBe(false);
  });

  it('returns empty metadata for non-objects without inventing content', () => {
    expect(sanitizeMetadata(null)).toEqual({});
    expect(sanitizeMetadata('oops')).toEqual({});
    expect(sanitizeMetadata(undefined)).toEqual({});
  });
});
