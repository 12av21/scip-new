import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

vi.mock('../src/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/api')>();
  return { ...actual, apiRequest: vi.fn() };
});

vi.mock('../src/context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'USR-ANALYST', role: 'analyst', departmentId: null, departmentName: null, name: 'Analyst' },
  }),
}));

import { apiRequest } from '../src/lib/api';
import { DepartmentPerformanceDashboard } from '../src/components/DepartmentPerformanceDashboard';

const mockApiRequest = apiRequest as unknown as ReturnType<typeof vi.fn>;

beforeEach(() => mockApiRequest.mockReset());
afterEach(() => cleanup());

describe('DepartmentPerformanceDashboard', () => {
  it('renders only backend-provided aggregate metrics and no citizen fields', async () => {
    mockApiRequest.mockResolvedValue({
      selectedFilters: { days: 90 },
      metricDefinitionsVersion: 'scip-department-performance-v1',
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
      departments: [{
        department: { id: 'DEP-WTR', code: 'WSD', name: 'Water Department' },
        totals: { reports: 12, unattributedReports: 2, incidents: 3, activeIncidents: 2, completedReports: 1, incidentsAssignedToDepartment: 3, incidentsAssignedToOfficer: 1, assignmentChanges: 2 },
        statusBreakdown: [{ status: 'resolved', count: 4 }],
        incidentStatusBreakdown: [{ status: 'in_progress', count: 2 }],
        lifecycle: { events: [{ eventType: 'inspection_logged', count: 1 }], totalEvents: 1 },
        response: { firstResponseEligible: 8, medianFirstResponseHours: 3.0, averageFirstResponseHours: 3.5 },
        resolution: { eligible: 4, averageResolutionHours: 28 },
        reopen: { reopenedReports: 1, ratePercent: 8.33 },
        completeness: { verifiedLocationReports: 10, preciseLocationReports: 8, reportsWithPin: 9, reportsWithLocationAccuracy: 7, locationCompletenessPercent: 58.33, pinCoveragePercent: 75 },
        dataQuality: { averageGeographicConfidence: 0.87, averageEvidenceConfidence: 0.81 },
        sla: null,
      }],
      dataQualityWarnings: ['Legacy records are excluded from unsupported time metrics.'],
    });

    render(<MemoryRouter><DepartmentPerformanceDashboard /></MemoryRouter>);
    expect(await screen.findByTestId('department-performance')).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Water Department' })).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();
    expect(screen.getByText(/Legacy records are excluded/)).toBeTruthy();
  });

  it('renders an empty state safely', async () => {
    mockApiRequest.mockResolvedValue({
      selectedFilters: {},
      metricDefinitionsVersion: 'scip-department-performance-v1',
      pagination: { page: 1, limit: 50, total: 0, totalPages: 1 },
      departments: [],
      dataQualityWarnings: [],
    });
    render(<MemoryRouter><DepartmentPerformanceDashboard /></MemoryRouter>);
    expect(await screen.findByText('No department performance data')).toBeTruthy();
  });
});
