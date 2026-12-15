import type {
  LocationSource,
  Report,
  ReportCategory,
  UrgencyLevel,
  VerificationStatusPayload,
} from '../types';

export class ApiError extends Error {
  public readonly status: number;
  public readonly details?: Record<string, string[]>;
  public readonly code?: string;
  public readonly retryAfterSeconds?: number;

  constructor(
    status: number,
    message: string,
    details?: Record<string, string[]>,
    code?: string,
    retryAfterSeconds?: number
  ) {
    super(message);
    this.status = status;
    this.details = details;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function extractFieldErrors(err: unknown): Record<string, string> {
  if (!(err instanceof ApiError) || !err.details) return {};
  const mapped: Record<string, string> = {};
  for (const [k, list] of Object.entries(err.details)) {
    if (Array.isArray(list) && list.length > 0) {
      mapped[k] = String(list[0]);
    }
  }
  return mapped;
}

export function resolveApiBaseUrl(raw?: string): string {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '');
  if (!trimmed) return '/api/v1';
  if (trimmed.endsWith('/api/v1')) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.pathname === '' || parsed.pathname === '/') {
        return `${trimmed}/api/v1`;
      }
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

const API_BASE_URL = resolveApiBaseUrl(import.meta.env.VITE_API_BASE_URL);

export function resolveMediaUrl(pathOrUrl: string): string {
  if (!pathOrUrl || /^https?:\/\//i.test(pathOrUrl)) {
    return pathOrUrl;
  }
  if (/^https?:\/\//i.test(API_BASE_URL)) {
    try {
      const origin = new URL(API_BASE_URL).origin;
      return pathOrUrl.startsWith('/') ? `${origin}${pathOrUrl}` : `${origin}/${pathOrUrl}`;
    } catch {
      return pathOrUrl;
    }
  }
  return pathOrUrl;
}

let inMemoryToken: string | null = null;
let onUnauthorizedCallback: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export function registerUnauthorizedHandler(cb: () => void): void {
  onUnauthorizedCallback = cb;
}

export async function fetchAuthenticatedMediaBlobUrl(pathOrUrl: string): Promise<string> {
  const url = resolveMediaUrl(pathOrUrl);
  const headers = new Headers();
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  const response = await fetch(url, { headers });
  if (!response.ok) {
    throw new ApiError(response.status, 'Unable to load protected evidence file.');
  }
  const blob = await response.blob();
  return URL.createObjectURL(blob);
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }

  const url = `${API_BASE_URL}${path}`;
  let response: Response;
  try {
    response = await fetch(url, { ...init, headers });
  } catch {
    throw new ApiError(0, 'Network connection failed. Verify backend server availability.');
  }

  if (response.status === 401) {
    if (inMemoryToken && onUnauthorizedCallback) {
      inMemoryToken = null;
      onUnauthorizedCallback();
    }
    const errBody = await response.json().catch(() => ({}));
    throw new ApiError(
      401,
      errBody.error || 'Session expired or authentication required.',
      errBody.details,
      errBody.code
    );
  }

  if (!response.ok) {
    const errBody = await response.json().catch(() => ({}));
    const retryAfterHeader = Number(response.headers.get('Retry-After'));
    throw new ApiError(
      response.status,
      errBody.error || `Request failed (${response.status})`,
      errBody.details,
      errBody.code,
      Number.isFinite(retryAfterHeader) && retryAfterHeader > 0 ? retryAfterHeader : undefined
    );
  }

  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('text/csv')) {
    return (await response.text()) as unknown as T;
  }
  return (await response.json()) as T;
}

export interface EditReportPayload {
  title?: string;
  description?: string;
  category?: ReportCategory;
  urgency?: UrgencyLevel;
  locationName?: string;
  latitude?: number;
  longitude?: number;
  pinCode?: string | null;
  locationSource?: LocationSource;
  locationAccuracyMeters?: number | null;
  address?: string | null;
  landmark?: string | null;
}

export async function editReport(id: string, payload: EditReportPayload): Promise<{ report: Report }> {
  return apiRequest<{ report: Report }>(`/reports/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function getVerificationStatus(): Promise<VerificationStatusPayload> {
  return apiRequest<VerificationStatusPayload>('/auth/verification/status');
}

export async function requestVerificationOtp(channel: 'email' | 'sms'): Promise<{
  sent: boolean;
  channel: 'email' | 'sms';
  maskedTarget: string;
  expiresAt: string;
  resendAvailableAt: string;
}> {
  return apiRequest('/auth/verification/request', {
    method: 'POST',
    body: JSON.stringify({ channel }),
  });
}

export async function confirmVerificationOtp(channel: 'email' | 'sms', code: string): Promise<{
  verified: boolean;
  channel: 'email' | 'sms';
  emailVerified: boolean;
  phoneVerified: boolean;
}> {
  return apiRequest('/auth/verification/confirm', {
    method: 'POST',
    body: JSON.stringify({ channel, code }),
  });
}
