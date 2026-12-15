import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const { mockUser, mockRefreshUser, mockLogin, mockLoginWithFirebase, mockRegister, mockSignInWithGoogle } = vi.hoisted(() => ({
  mockUser: {
    id: 'USR-CIT-01',
    name: 'Priya Sharma',
    email: 'citizen.jane@scip.gov',
    role: 'citizen' as const,
    phone: '+91-9876543220',
    emailVerified: false,
    phoneVerified: false,
    status: 'active' as const,
  },
  mockRefreshUser: vi.fn(),
  mockLogin: vi.fn(),
  mockLoginWithFirebase: vi.fn(),
  mockRegister: vi.fn(),
  mockSignInWithGoogle: vi.fn(),
}));

vi.mock('../src/context/AuthContext', () => ({
  useAuth: () => ({
    user: mockUser,
    allowCitizenRegistration: true,
    refreshUser: mockRefreshUser,
    login: mockLogin,
    loginWithFirebase: mockLoginWithFirebase,
    register: mockRegister,
  }),
}));

vi.mock('../src/lib/firebaseAuth', () => ({
  completeEmailOtpIfPresent: vi.fn(),
  completePhoneOtp: vi.fn(),
  firebaseAuthEnabled: true,
  sendEmailOtp: vi.fn(),
  sendPhoneOtp: vi.fn(),
  signInWithGoogle: mockSignInWithGoogle,
}));

vi.mock('../src/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/api')>();
  return {
    ...actual,
    apiRequest: vi.fn(),
    uploadFiles: vi.fn(),
    editReport: vi.fn(),
    getVerificationStatus: vi.fn(),
    requestVerificationOtp: vi.fn(),
    confirmVerificationOtp: vi.fn(),
    fetchAuthenticatedMediaBlobUrl: vi.fn(async () => 'blob:mock-image'),
  };
});

import * as api from '../src/lib/api';
import { LanguageProvider } from '../src/context/LanguageContext';
import { RegisterPage } from '../src/pages/AuthPages';
import { CitizenProfilePage } from '../src/pages/CitizenNotificationsAndProfile';
import { CitizenReportsPage } from '../src/pages/CitizenReportsPage';
import { NewReportWizardPage } from '../src/pages/NewReportWizardPage';

beforeEach(() => {
  vi.resetAllMocks();
  mockRefreshUser.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
});

describe('Frontend Validation, Verification & Edit Forms', () => {
  it('prevents registration when the full name is numeric, even on direct submit', () => {
    render(
      <MemoryRouter>
        <RegisterPage />
      </MemoryRouter>
    );

    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: '1234567890' } });
    fireEvent.change(screen.getByLabelText(/Email/i), { target: { value: 'citizen@example.org' } });
    fireEvent.change(screen.getByLabelText(/^Password/i), { target: { value: 'StrongPass#123' } });
    fireEvent.change(screen.getByLabelText(/Confirm Password/i), { target: { value: 'StrongPass#123' } });
    fireEvent.click(screen.getByRole('button', { name: /Create Account/i }));

    expect(screen.getByText(/Use letters, spaces, hyphens/i)).toBeTruthy();
    expect(mockRegister).not.toHaveBeenCalled();
  });

  it('validates registration fields on blur and submit (invalid email, Indian mobile, password) and locks double-submit', async () => {
    render(
      <MemoryRouter>
        <RegisterPage />
      </MemoryRouter>
    );

    const nameInput = screen.getByLabelText(/Full Name/i);
    const emailInput = screen.getByLabelText(/Email/i);
    const phoneInput = screen.getByLabelText(/Mobile/i);
    const passwordInput = screen.getByLabelText(/^Password/i);
    const confirmPasswordInput = screen.getByLabelText(/Confirm Password/i);

    fireEvent.change(nameInput, { target: { value: 'A' } });
    fireEvent.blur(nameInput);
    expect(screen.getByText(/at least 2 characters/i)).toBeTruthy();

    fireEvent.change(nameInput, { target: { value: '1234567890' } });
    fireEvent.blur(nameInput);
    expect(screen.getByText(/Use letters, spaces, hyphens/i)).toBeTruthy();

    fireEvent.change(nameInput, { target: { value: 'O’Connor Sharma' } });
    fireEvent.blur(nameInput);
    expect(screen.queryByText(/Use letters, spaces, hyphens/i)).toBeNull();

    fireEvent.change(emailInput, { target: { value: 'bad-email' } });
    fireEvent.blur(emailInput);
    expect(screen.getByText(/valid email/i)).toBeTruthy();

    fireEvent.change(phoneInput, { target: { value: '1234567890' } });
    fireEvent.blur(phoneInput);
    expect(screen.getByText(/valid 10-digit Indian mobile/i)).toBeTruthy();

    fireEvent.change(passwordInput, { target: { value: 'short' } });
    fireEvent.blur(passwordInput);
    expect(screen.getByText(/at least 8 characters/i)).toBeTruthy();
    expect(mockRegister).not.toHaveBeenCalled();

    let resolveReg!: () => void;
    mockRegister.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveReg = resolve;
        })
    );
    fireEvent.change(nameInput, { target: { value: 'Priya Citizen' } });
    fireEvent.change(emailInput, { target: { value: 'priya@example.org' } });
    fireEvent.change(phoneInput, { target: { value: '+91-9876543210' } });
    fireEvent.change(passwordInput, { target: { value: 'StrongPass#123' } });
    fireEvent.change(confirmPasswordInput, { target: { value: 'DifferentPass#123' } });
    fireEvent.blur(confirmPasswordInput);
    expect(screen.getByText(/Passwords do not match/i)).toBeTruthy();
    fireEvent.change(confirmPasswordInput, { target: { value: 'StrongPass#123' } });

    const submitBtn = screen.getByRole('button', { name: /Create Account/i }) as HTMLButtonElement;
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);
    await waitFor(() => {
      expect(mockRegister).toHaveBeenCalledTimes(1);
      expect(submitBtn.disabled).toBe(true);
    });
    resolveReg();
  });

  it('offers Google sign-up and exchanges the Firebase token for a SCIP session', async () => {
    mockSignInWithGoogle.mockResolvedValue({
      user: { getIdToken: vi.fn().mockResolvedValue('firebase-id-token') },
    });
    mockLoginWithFirebase.mockResolvedValue({ ...mockUser, role: 'citizen' });

    render(
      <MemoryRouter>
        <RegisterPage />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('button', { name: /Sign up with Google/i }));

    await waitFor(() => {
      expect(mockSignInWithGoogle).toHaveBeenCalledTimes(1);
      expect(mockLoginWithFirebase).toHaveBeenCalledWith('firebase-id-token');
    });
  });

  it('rejects oversized or non-image files client-side and validates Null Island coordinates in NewReportWizardPage', async () => {
    vi.mocked(api.apiRequest).mockResolvedValue({
      states: [{ id: 'IN-UT-DL', name: 'Delhi', type: 'ut' }],
      districts: [],
      localities: [],
    });

    render(
      <MemoryRouter>
        <NewReportWizardPage />
      </MemoryRouter>
    );

    // Step 1 validation error on empty Continue
    fireEvent.click(screen.getByRole('button', { name: /Continue/i }));
    expect(screen.getByText(/Issue headline is required/i)).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/Issue Headline/i), { target: { value: 'abc' } });
    fireEvent.blur(screen.getByLabelText(/Issue Headline/i));
    expect(screen.getByText(/Issue headline must be at least 5 characters/i)).toBeTruthy();

    // Fill Step 1 validly and advance to Step 2
    fireEvent.change(screen.getByLabelText(/Issue Headline/i), {
      target: { value: 'Waterlogging near Sector 4 Gate' },
    });
    fireEvent.change(screen.getByLabelText(/Detailed Observation/i), {
      target: { value: 'Stormwater drain clogged causing 10 inches standing water.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Continue/i }));

    // Enter Null Island coordinates (0, 0) and invalid PIN on Step 2
    const latInput = screen.getByLabelText(/Latitude/i);
    const lngInput = screen.getByLabelText(/Longitude/i);
    const pinInput = screen.getByLabelText(/PIN Code/i);
    fireEvent.change(latInput, { target: { value: '0' } });
    fireEvent.change(lngInput, { target: { value: '0' } });
    fireEvent.change(pinInput, { target: { value: '010001' } });
    fireEvent.blur(pinInput);
    expect(screen.getByText(/6-digit Indian PIN code/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Continue/i }));
    expect(screen.getByText(/Coordinates \(0, 0\) cannot be used/i)).toBeTruthy();

    // Fix Step 2 and move to Step 3
    fireEvent.change(screen.getByLabelText(/Spot \/ Street Name/i), { target: { value: 'Sector 4 Gate' } });
    fireEvent.change(latInput, { target: { value: '28.6150' } });
    fireEvent.change(lngInput, { target: { value: '77.2100' } });
    fireEvent.change(pinInput, { target: { value: '110001' } });
    fireEvent.click(screen.getByRole('button', { name: /Continue/i }));

    // Reject unsupported file client-side
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const badFile = new File(['MZ_EXECUTABLE'], 'payload.exe', { type: 'application/x-msdownload' });
    fireEvent.change(fileInput, { target: { files: [badFile] } });
    expect(screen.getAllByText(/only JPG, PNG, and WEBP/i).length).toBeGreaterThanOrEqual(1);
  });

  it('shows unconfigured OTP provider status honestly without marking citizen verified in CitizenProfilePage', async () => {
    vi.mocked(api.getVerificationStatus).mockResolvedValue({
      emailVerified: false,
      phoneVerified: false,
      email: 'citizen.jane@scip.gov',
      phone: '+91-9876543220',
      providers: {
        email: { configured: false, provider: 'not_configured' },
        sms: { configured: false, provider: 'not_configured' },
      },
    });

    render(
      <MemoryRouter>
        <LanguageProvider>
          <CitizenProfilePage />
        </LanguageProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/Contact Identity Verification/i)).toBeTruthy();
    });
    expect(screen.getAllByText(/Unverified/i).length).toBeGreaterThanOrEqual(2);
    const providerButtons = screen.getAllByRole('button', { name: /Provider Not Configured/i }) as HTMLButtonElement[];
    expect(providerButtons.length).toBe(2);
    expect(providerButtons[0].disabled).toBe(true);
  });

  it('validates and submits Citizen Edit Report flow in CitizenReportsPage', async () => {
    const sampleReport = {
      id: 'REP-EDIT-1',
      title: 'Original road pothole title',
      description: 'Original description with more than twelve characters.',
      category: 'Roads & Traffic' as const,
      subcategory: null,
      urgency: 'medium' as const,
      locationName: 'Sector 4 Avenue',
      latitude: 28.6142,
      longitude: 77.2091,
      stateId: null,
      districtId: null,
      subDistrictId: null,
      blockId: null,
      localityId: null,
      pinCode: '110001',
      locationSource: 'manual_map' as const,
      locationAccuracyMeters: null,
      address: null,
      landmark: null,
      geographicConfidence: 0.88,
      evidenceConfidence: 0.78,
      dataIntegrityStatus: 'verified' as const,
      status: 'analyzed' as const,
      citizenId: 'USR-CIT-01',
      citizenName: 'Priya Sharma',
      citizenEmail: 'citizen.jane@scip.gov',
      incidentId: null,
      images: [],
      createdAt: '2026-10-03T08:00:00Z',
      updatedAt: '2026-10-03T08:00:00Z',
    };

    vi.mocked(api.apiRequest).mockImplementation(async (path: string) => {
      if (path.startsWith('/reports/REP-EDIT-1/priority')) {
        return { score: 62, priority: 'P2_HIGH', factors: [] };
      }
      if (path.startsWith('/reports/REP-EDIT-1')) {
        return {
          report: sampleReport,
          analysis: {
            id: 'AN-1',
            reportId: 'REP-EDIT-1',
            predictedCategory: 'Roads & Traffic',
            confidence: 0.9,
            severityIndicator: 'medium',
            keywords: ['pothole'],
            evidenceConfidence: 0.78,
            geographicConfidence: 0.88,
            modelUsed: 'SCIP-TFIDF-NB-v2',
            dataIntegrityNote: 'Manual pin verified.',
            createdAt: '2026-10-03T08:00:00Z',
          },
          riskScore: {
            entityType: 'report',
            entityId: 'REP-EDIT-1',
            score: 62,
            priority: 'P2_HIGH',
            explanation: 'Moderate roadway hazard.',
            factors: [],
          },
          civicIntelligence: {
            reportId: 'REP-EDIT-1',
            ulbType: 'Municipal Corporation',
            recommendedAuthority: 'Public Works Dept',
            applicableSchemes: [],
          },
        };
      }
      return { items: [sampleReport] };
    });

    vi.mocked(api.editReport).mockResolvedValue({
      report: {
        ...sampleReport,
        title: 'Updated road pothole hazard',
        description: 'Updated description with sufficient detail for repair crew.',
        urgency: 'high',
        locationName: 'Sector 4 Avenue Gate 2',
        updatedAt: '2026-10-03T09:00:00Z',
      },
    });

    render(
      <MemoryRouter>
        <CitizenReportsPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Edit Report/i })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /Edit Report/i }));

    const titleField = screen.getByLabelText(/^Title$/i);
    fireEvent.change(titleField, { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Changes/i }));
    expect(screen.getByText(/at least 5 characters/i)).toBeTruthy();
    expect(api.editReport).not.toHaveBeenCalled();

    fireEvent.change(titleField, { target: { value: 'Updated road pothole hazard' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Changes/i }));

    await waitFor(() => {
      expect(api.editReport).toHaveBeenCalledTimes(1);
    });
  });
});
