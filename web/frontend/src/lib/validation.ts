import {
  REPORT_CATEGORIES,
  type IncidentStatus,
  type LocationSource,
  type ReportCategory,
  type ReportStatus,
  type UrgencyLevel,
  type UserRole,
} from '../types';

export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const PERSON_NAME_REGEX = /^\p{L}[\p{L}\p{M}]*(?:(?:\s+|['’.-]\s*)\p{L}[\p{L}\p{M}]*)*$/u;
export const INDIAN_MOBILE_REGEX = /^(?:\+91[- ]?)?[6-9]\d{9}$/;
export const INDIAN_PIN_REGEX = /^[1-9]\d{5}$/;
export const TRACKING_ID_REGEX = /^[A-Z0-9_-]{3,60}$/i;
export const DEPT_CODE_REGEX = /^[A-Z0-9_-]{2,20}$/i;
export const OTP_CODE_REGEX = /^\d{6}$/;

export const ALLOWED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_IMAGE_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGE_COUNT = 4;

export const REPORT_EDITABLE_STATUSES: ReadonlySet<ReportStatus> = new Set<ReportStatus>([
  'submitted',
  'processing',
  'analyzed',
  'linked',
  'under_review',
]);

export const URGENCY_VALUES: readonly UrgencyLevel[] = ['low', 'medium', 'high', 'critical'];
export const LOCATION_SOURCES: readonly LocationSource[] = ['gps', 'manual_map', 'geocoded', 'preset', 'unverified'];

export const INCIDENT_TRANSITIONS: Record<IncidentStatus, readonly IncidentStatus[]> = {
  potential: ['potential', 'under_review', 'confirmed', 'in_progress', 'resolved', 'dismissed'],
  under_review: ['under_review', 'confirmed', 'in_progress', 'resolved', 'closed', 'dismissed'],
  confirmed: ['confirmed', 'under_review', 'in_progress', 'resolved', 'closed', 'dismissed'],
  in_progress: ['in_progress', 'under_review', 'resolved', 'closed', 'dismissed'],
  resolved: ['resolved', 'closed', 'in_progress', 'under_review'],
  closed: ['closed', 'in_progress'],
  dismissed: ['dismissed'],
};

export function getAllowedIncidentTransitions(from: IncidentStatus): IncidentStatus[] {
  return [...(INCIDENT_TRANSITIONS[from] ?? [from])];
}

export function canTransitionIncidentStatus(from: IncidentStatus, to: IncidentStatus): boolean {
  return (INCIDENT_TRANSITIONS[from] ?? []).includes(to);
}

const PROMPT_INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above|system)\s+instructions?/i,
  /disregard\s+.*instructions?/i,
  /reveal\s+(your\s+)?(system|initial|hidden)\s+(prompt|instructions?|secrets?)/i,
  /bypass\s+.*(role|permission|authorization|rbac|auth)/i,
  /<\s*system\s*>|\[SYSTEM\]|###\s*INSTRUCTION/i,
];

export function hasPromptInjectionPattern(text: string): boolean {
  return PROMPT_INJECTION_PATTERNS.some((re) => re.test(text));
}

export function validateRequiredText(value: string, label: string, min: number, max: number): string | null {
  const trimmed = value.trim();
  if (!trimmed) return `${label} is required.`;
  if (trimmed.length < min) return `${label} must be at least ${min} characters.`;
  if (trimmed.length > max) return `${label} cannot exceed ${max} characters.`;
  return null;
}

export function validatePersonName(value: string, label = 'Full name', min = 2, max = 100): string | null {
  const trimmed = value.trim();
  if (!trimmed) return `${label} is required.`;
  if (trimmed.length < min) return `${label} must be at least ${min} characters.`;
  if (trimmed.length > max) return `${label} cannot exceed ${max} characters.`;
  if (!PERSON_NAME_REGEX.test(trimmed)) {
    return 'Use letters, spaces, hyphens, apostrophes, or periods for the name.';
  }
  return null;
}

export function validateEmail(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return 'Email address is required.';
  if (trimmed.length > 150) return 'Email address cannot exceed 150 characters.';
  if (!EMAIL_REGEX.test(trimmed)) return 'Enter a valid email address.';
  return null;
}

export function validatePassword(value: string, required = true): string | null {
  if (!value) return required ? 'Password is required.' : null;
  if (value.length < 8) return 'Password must be at least 8 characters.';
  if (value.length > 128) return 'Password cannot exceed 128 characters.';
  return null;
}

export function validateOptionalIndianMobile(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const normalized = trimmed.replace(/\s+/g, ' ');
  if (!INDIAN_MOBILE_REGEX.test(normalized)) {
    return 'Enter a valid 10-digit Indian mobile number (optionally prefixed with +91).';
  }
  return null;
}

export function normalizeIndianMobile(value: string): string {
  const digits = value.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return `+91${digits.slice(2)}`;
  if (digits.length === 10) return `+91${digits}`;
  return value.trim();
}

export function validateOptionalPinCode(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!INDIAN_PIN_REGEX.test(trimmed)) {
    return 'Enter a valid 6-digit Indian PIN code (cannot start with 0).';
  }
  return null;
}

export function validateLatitude(value: number): string | null {
  if (!Number.isFinite(value) || value < -90 || value > 90) {
    return 'Latitude must be a valid number between -90 and 90.';
  }
  return null;
}

export function validateLongitude(value: number): string | null {
  if (!Number.isFinite(value) || value < -180 || value > 180) {
    return 'Longitude must be a valid number between -180 and 180.';
  }
  return null;
}

export function validateCoordinates(
  lat: number,
  lng: number,
  accuracyMeters?: number | null
): { latitude?: string; longitude?: string; accuracy?: string } {
  const errors: { latitude?: string; longitude?: string; accuracy?: string } = {};
  const latErr = validateLatitude(lat);
  const lngErr = validateLongitude(lng);
  if (latErr) errors.latitude = latErr;
  if (lngErr) errors.longitude = lngErr;
  if (!latErr && !lngErr && Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) {
    errors.latitude = 'Coordinates (0, 0) cannot be used as a report location.';
    errors.longitude = 'Provide a valid non-zero longitude.';
  }
  if (accuracyMeters !== undefined && accuracyMeters !== null) {
    if (!Number.isFinite(accuracyMeters) || accuracyMeters < 0 || accuracyMeters > 50_000) {
      errors.accuracy = 'GPS accuracy must be between 0 and 50,000 meters.';
    }
  }
  return errors;
}

export function validateCategory(value: string): string | null {
  if (!REPORT_CATEGORIES.includes(value as ReportCategory)) {
    return 'Select a valid civic report category.';
  }
  return null;
}

export function validateUrgency(value: string): string | null {
  if (!URGENCY_VALUES.includes(value as UrgencyLevel)) {
    return 'Select a valid urgency level.';
  }
  return null;
}

export function validateNumericRange(
  value: number,
  label: string,
  min: number,
  max: number,
  integer = false
): string | null {
  if (!Number.isFinite(value)) return `${label} must be a valid number.`;
  if (integer && !Number.isInteger(value)) return `${label} must be a whole number.`;
  if (value < min || value > max) return `${label} must be between ${min} and ${max}.`;
  return null;
}

export function validateDateOrder(fromValue: string, toValue: string): string | null {
  if (!fromValue || !toValue) return null;
  const fromMs = Date.parse(fromValue);
  const toMs = Date.parse(toValue);
  if (Number.isNaN(fromMs) || Number.isNaN(toMs)) return 'Enter valid dates.';
  if (fromMs > toMs) return 'Start date must not be later than end date.';
  return null;
}

export function validateImageFiles(files: File[], existingCount: number): string | null {
  if (files.length === 0) return null;
  if (existingCount + files.length > MAX_IMAGE_COUNT) {
    return `You can attach at most ${MAX_IMAGE_COUNT} images per submission.`;
  }
  for (const file of files) {
    if (!ALLOWED_IMAGE_MIME_TYPES.includes(file.type as (typeof ALLOWED_IMAGE_MIME_TYPES)[number])) {
      return `Unsupported file type for "${file.name}". Only JPG, PNG, and WEBP images are allowed.`;
    }
    if (file.size <= 0) {
      return `File "${file.name}" is empty.`;
    }
    if (file.size > MAX_IMAGE_FILE_BYTES) {
      return `File "${file.name}" exceeds the 5 MB size limit.`;
    }
  }
  return null;
}

export function validateTrackingId(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return 'Enter a reference ID to track.';
  if (!TRACKING_ID_REGEX.test(trimmed)) {
    return 'Reference ID must be 3 to 60 letters, numbers, hyphens, or underscores.';
  }
  return null;
}

export function validateOtpCode(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return 'Enter the 6-digit verification code.';
  if (!OTP_CODE_REGEX.test(trimmed)) return 'Verification code must be exactly 6 digits.';
  return null;
}

export function validatePromptQuery(value: string, min = 2, max = 500): string | null {
  const lenErr = validateRequiredText(value, 'Question', min, max);
  if (lenErr) return lenErr;
  if (hasPromptInjectionPattern(value)) {
    return 'Your prompt contains disallowed instruction-override patterns. Please ask a civic question directly.';
  }
  return null;
}

export function validateDepartmentForm(values: {
  code: string;
  name: string;
  headName: string;
  email: string;
  phone: string;
  description: string;
  categoriesCovered: ReportCategory[];
}): Record<string, string> {
  const errors: Record<string, string> = {};
  const trimmedCode = values.code.trim();
  if (!trimmedCode) errors.code = 'Department code is required.';
  else if (!DEPT_CODE_REGEX.test(trimmedCode)) errors.code = 'Code must be 2-20 letters, numbers, or hyphens.';

  const nameErr = validateRequiredText(values.name, 'Department name', 3, 120);
  if (nameErr) errors.name = nameErr;

  const headErr = validateRequiredText(values.headName, 'Department head', 2, 100);
  if (headErr) errors.headName = headErr;

  const emailErr = validateEmail(values.email);
  if (emailErr) errors.email = emailErr;

  const phoneErr = validateRequiredText(values.phone, 'Contact phone', 4, 30);
  if (phoneErr) errors.phone = phoneErr;

  const descErr = validateRequiredText(values.description, 'Scope summary', 5, 500);
  if (descErr) errors.description = descErr;

  if (values.categoriesCovered.length === 0) {
    errors.categories = 'Select at least one civic category covered by this department.';
  }
  return errors;
}

export function validateCreateUserForm(values: {
  name: string;
  email: string;
  role: UserRole;
  departmentId: string;
  phone?: string;
  password: string;
}): Record<string, string> {
  const errors: Record<string, string> = {};
  const nameErr = validateRequiredText(values.name, 'Full name', 2, 100);
  if (nameErr) errors.name = nameErr;

  const emailErr = validateEmail(values.email);
  if (emailErr) errors.email = emailErr;

  if (values.phone) {
    const phoneErr = validateOptionalIndianMobile(values.phone);
    if (phoneErr) errors.phone = phoneErr;
  }

  const pwErr = validatePassword(values.password, true);
  if (pwErr) errors.password = pwErr;

  if (values.role === 'dept_officer' && !values.departmentId) {
    errors.departmentId = 'Select a department for Department Officer accounts.';
  }
  return errors;
}
