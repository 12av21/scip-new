import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../src/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/api')>();
  return { ...actual, apiRequest: vi.fn() };
});

vi.mock('../src/context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'USR-OFF-01', role: 'dept_officer', departmentId: 'DEP-WTR', departmentName: 'Water', name: 'Water Desk', email: 'water@scip.gov' },
  }),
}));

import { apiRequest } from '../src/lib/api';
import { AssistantPage } from '../src/pages/AssistantPage';

const mockApiRequest = apiRequest as unknown as ReturnType<typeof vi.fn>;

beforeEach(() => mockApiRequest.mockReset());
afterEach(() => cleanup());

function mockBackend() {
  mockApiRequest.mockImplementation(async (path: string, options?: { method?: string }) => {
    if (typeof path !== 'string') return {};
    const method = options?.method ?? 'GET';
    if (path === '/assistant/conversations' && method === 'POST') {
      return { conversation: { id: 'CONV-1', userId: 'USR-OFF-01', title: 'Chat', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' } };
    }
    if (path === '/assistant/conversations') return { conversations: [] };
    if (path === '/assistant/suggested-questions') return { questions: ['Why was priority assigned to REP-2026-001?'] };
    if (path.startsWith('/reports?')) {
      return { items: [{ id: 'REP-2026-001', title: 'Water accumulation', status: 'assigned', category: 'Water & Drainage', locationName: 'Sector 4', latitude: 26.9, longitude: 75.7, urgency: 'high', citizenId: 'USR-CIT-01', citizenName: 'Citizen', citizenEmail: 'c@example.com', incidentId: null, images: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }] };
    }
    if (path.includes('/assistant-summary')) {
      return {
        summary: {
          reportId: 'REP-2026-001',
          summary: { title: 'Water accumulation', status: 'assigned', category: 'Water & Drainage', locationName: 'Sector 4' },
          priorityExplanation: ['Risk score 72/100 (P2_HIGH)'],
          similarReports: [],
          suggestedInvestigationSteps: ['Verify location on site.'],
          suggestedDepartmentAction: 'Water department should inspect.',
          draftCitizenResponse: 'Dear citizen, your report REP-2026-001 is assigned.',
          uncertaintyNotes: ['Location source is gps.'],
          lifecycle: [],
          officerDecision: null,
          incident: null,
        },
      };
    }
    if (path.includes('/response-drafts') && !path.includes('response-drafts/')) return { drafts: [] };
    if (path.includes('/responses')) return { responses: [] };
    if (path === '/assistant/conversations' ) return { conversations: [] };
    if (path.startsWith('/assistant/conversations/') && path.endsWith('/messages')) {
      return {
        userMessage: { id: 'MSG-U1', conversationId: 'CONV-1', role: 'user', content: 'Why was priority assigned?', metadata: {}, createdAt: '2026-01-01T00:00:00Z' },
        assistantMessage: {
          id: 'MSG-A1',
          conversationId: 'CONV-1',
          role: 'assistant',
          content: 'Priority reflects hazards.',
          metadata: {
            intent: 'priority_explanation',
            directAnswer: 'The recorded AI priority assessment is P1 (confidence 82%).',
            reportReferences: ['REP-2026-001'],
            evidenceReferences: ['Risk score 72/100'],
            uncertaintyNotes: ['Human decision overrides AI score.'],
            suggestedActions: ['Verify assessment on site.'],
            modelUsed: 'scip-deterministic-conversational-v1',
            isLocalFallback: true,
          },
          createdAt: '2026-01-01T00:00:00Z',
        },
        answer: { suggestedQuestions: [] },
      };
    }
    if (path === '/assistant/conversations') return { conversations: [] };
    if (path.startsWith('/assistant/conversations')) {
      return {
        conversation: { id: 'CONV-1', userId: 'USR-OFF-01', title: 'Chat', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
        messages: [
          { id: 'MSG-U1', conversationId: 'CONV-1', role: 'user', content: 'Why was priority assigned?', metadata: {}, createdAt: '2026-01-01T00:00:00Z' },
          {
            id: 'MSG-A1',
            conversationId: 'CONV-1',
            role: 'assistant',
            content: 'Priority reflects hazards.',
            metadata: {
              intent: 'priority_explanation',
              directAnswer: 'The recorded AI priority assessment is P1 (confidence 82%).',
              reportReferences: ['REP-2026-001'],
              evidenceReferences: ['Risk score 72/100'],
              uncertaintyNotes: ['Human decision overrides AI score.'],
              suggestedActions: ['Verify assessment on site.'],
              modelUsed: 'scip-deterministic-conversational-v1',
              isLocalFallback: true,
            },
            createdAt: '2026-01-01T00:00:00Z',
          },
        ],
      };
    }
    return {};
  });
}

describe('AssistantPage', () => {
  it('renders chat with suggested questions, officer summary, and draft workflow', async () => {
    mockBackend();
    render(
      <MemoryRouter>
        <AssistantPage />
      </MemoryRouter>
    );

    expect(await screen.findByTestId('assistant-page')).toBeTruthy();
    expect(await screen.findByText(/Ask the SCIP Assistant/)).toBeTruthy();
    expect((await screen.findAllByText(/Why was priority assigned/)).length).toBeGreaterThan(0);

    // Officer summary loads for the selected report
    expect(await screen.findByText(/Risk score 72\/100/)).toBeTruthy();
    expect(screen.getAllByText(/Verify location on site/).length).toBeGreaterThan(0);
    expect(screen.getByDisplayValue(/Dear citizen, your report REP-2026-001 is assigned/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Create AI draft/ })).toBeTruthy();
  });

  it('sends a chat message and renders structured grounded answer', async () => {
    mockBackend();
    render(
      <MemoryRouter>
        <AssistantPage />
      </MemoryRouter>
    );
    expect(await screen.findByTestId('assistant-page')).toBeTruthy();

    const input = screen.getByLabelText(/Ask the SCIP Assistant/i);
    fireEvent.change(input, { target: { value: 'Why was priority assigned?' } });
    fireEvent.click(screen.getByRole('button', { name: /^Ask$/ }));

    expect(await screen.findByText(/recorded AI priority assessment is P1/)).toBeTruthy();
    expect((await screen.findAllByText(/REP-2026-001/)).length).toBeGreaterThan(0);
    expect(screen.getByTestId('report-references')).toBeTruthy();
    expect(screen.getAllByText(/AI suggestion, not an official decision/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Verify assessment on site/)).toBeTruthy();
  });
});
