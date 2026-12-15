import { z } from 'zod';
import { REPORT_CATEGORIES } from '../models/types.js';
import type { IncidentStatus, LocationSource, Report, ReportCategory, ReportStatus } from '../models/types.js';

export const REPORT_CATEGORY_VALUES = REPORT_CATEGORIES.map((c) => c.displayName) as [
  ReportCategory,
  ...ReportCategory[],
];

export const REPORT_STATUS_VALUES = [
  'submitted',
  'processing',
  'analyzed',
  'linked',
  'under_review',
  'assigned',
  'resolved',
  'closed',
] as const satisfies readonly ReportStatus[];

export const REPORT_EDITABLE_STATUSES: ReadonlySet<ReportStatus> = new Set<ReportStatus>([
  'submitted',
  'processing',
  'analyzed',
  'linked',
  'under_review',
]);

export const INCIDENT_TRANSITIONS: Record<IncidentStatus, readonly IncidentStatus[]> = {
  potential: ['potential', 'under_review', 'confirmed', 'in_progress', 'resolved', 'dismissed'],
  under_review: ['under_review', 'confirmed', 'in_progress', 'resolved', 'closed', 'dismissed'],
  confirmed: ['confirmed', 'under_review', 'in_progress', 'resolved', 'closed', 'dismissed'],
  in_progress: ['in_progress', 'under_review', 'resolved', 'closed', 'dismissed'],
  resolved: ['resolved', 'closed', 'in_progress', 'under_review'],
  closed: ['closed', 'in_progress'],
  dismissed: ['dismissed'],
};

export function canTransitionIncidentStatus(from: IncidentStatus, to: IncidentStatus): boolean {
  const allowed = INCIDENT_TRANSITIONS[from];
  return Array.isArray(allowed) ? allowed.includes(to) : false;
}

export const INDIAN_MOBILE_REGEX = /^(?:\+91[- ]?)?[6-9]\d{9}$/;
export const INDIAN_PIN_REGEX = /^[1-9]\d{5}$/;
export const SAFE_ENTITY_ID_REGEX = /^[A-Za-z0-9_-]{3,80}$/;
export const SAFE_TRACKING_ID_REGEX = /^[A-Z0-9_-]{3,60}$/i;
export const UUID_UPLOAD_FILENAME_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp)$/i;
export const SAFE_UPLOAD_URL_REGEX =
  /^\/uploads\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp)$/i;

export const DEFAULT_DELHI_LAT = 28.6142;
export const DEFAULT_DELHI_LNG = 77.2091;

export function isValidIndianMobile(value: string): boolean {
  const normalized = value.trim().replace(/\s+/g, ' ');
  return INDIAN_MOBILE_REGEX.test(normalized);
}

export function normalizeIndianMobile(value: string): string {
  const digits = value.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return `+91${digits.slice(2)}`;
  }
  if (digits.length === 10) {
    return `+91${digits}`;
  }
  return value.trim();
}

export function isSafeUploadReference(value: string): boolean {
  return SAFE_UPLOAD_URL_REGEX.test(value.trim());
}

export interface CoordinateAssessment {
  valid: boolean;
  error?: string;
  isNearDefaultPin: boolean;
  locationEvidence: 'gps_declared' | 'manual_pin' | 'geocoded_ref' | 'preset_centroid' | 'uncertain';
  geographicConfidence: number;
  dataIntegrityStatus: Report['dataIntegrityStatus'];
}

export function assessLocationEvidence(params: {
  latitude: number;
  longitude: number;
  locationSource: LocationSource;
  accuracyMeters?: number | null;
}): CoordinateAssessment {
  const { latitude, longitude, locationSource, accuracyMeters } = params;
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    return {
      valid: false,
      error: 'Latitude must be a finite number between -90 and 90.',
      isNearDefaultPin: false,
      locationEvidence: 'uncertain',
      geographicConfidence: 0,
      dataIntegrityStatus: 'unverified_coords',
    };
  }
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return {
      valid: false,
      error: 'Longitude must be a finite number between -180 and 180.',
      isNearDefaultPin: false,
      locationEvidence: 'uncertain',
      geographicConfidence: 0,
      dataIntegrityStatus: 'unverified_coords',
    };
  }
  if (Math.abs(latitude) < 0.0001 && Math.abs(longitude) < 0.0001) {
    return {
      valid: false,
      error: 'Coordinates (0, 0) appear to be an unset default placeholder. Please provide the actual location.',
      isNearDefaultPin: false,
      locationEvidence: 'uncertain',
      geographicConfidence: 0,
      dataIntegrityStatus: 'unverified_coords',
    };
  }
  if (accuracyMeters !== undefined && accuracyMeters !== null) {
    if (!Number.isFinite(accuracyMeters) || accuracyMeters < 0 || accuracyMeters > 50_000) {
      return {
        valid: false,
        error: 'GPS accuracy must be between 0 and 50,000 meters.',
        isNearDefaultPin: false,
        locationEvidence: 'uncertain',
        geographicConfidence: 0,
        dataIntegrityStatus: 'unverified_coords',
      };
    }
  }

  const isNearDefaultPin =
    Math.abs(latitude - DEFAULT_DELHI_LAT) < 0.0001 && Math.abs(longitude - DEFAULT_DELHI_LNG) < 0.0001;

  // Never treat client-declared GPS blindly as hardware-authenticated truth.
  // Low GPS precision (>1500m) or exact default coordinates with missing precision lower trust.
  const lowGpsPrecision = typeof accuracyMeters === 'number' && accuracyMeters > 1500;
  const suspiciousGpsDefault = locationSource === 'gps' && isNearDefaultPin && (accuracyMeters === undefined || accuracyMeters === null);

  if (locationSource === 'unverified') {
    return {
      valid: true,
      isNearDefaultPin,
      locationEvidence: 'uncertain',
      geographicConfidence: 0.55,
      dataIntegrityStatus: 'unverified_coords',
    };
  }
  if (locationSource === 'preset') {
    return {
      valid: true,
      isNearDefaultPin,
      locationEvidence: 'preset_centroid',
      geographicConfidence: 0.72,
      dataIntegrityStatus: 'partial',
    };
  }
  if (locationSource === 'geocoded') {
    return {
      valid: true,
      isNearDefaultPin,
      locationEvidence: 'geocoded_ref',
      geographicConfidence: 0.8,
      dataIntegrityStatus: 'partial',
    };
  }
  if (locationSource === 'manual_map') {
    return {
      valid: true,
      isNearDefaultPin,
      locationEvidence: 'manual_pin',
      geographicConfidence: 0.88,
      dataIntegrityStatus: 'verified',
    };
  }

  // locationSource === 'gps'
  if (lowGpsPrecision || suspiciousGpsDefault) {
    return {
      valid: true,
      isNearDefaultPin,
      locationEvidence: 'uncertain',
      geographicConfidence: 0.68,
      dataIntegrityStatus: 'partial',
    };
  }

  return {
    valid: true,
    isNearDefaultPin,
    locationEvidence: 'gps_declared',
    geographicConfidence: 0.94,
    dataIntegrityStatus: 'verified',
  };
}

export function maskEmail(email: string): string {
  const trimmed = email.trim();
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 0) return '***';
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}***@${domain}`;
}

export function maskPhone(phone: string | null | undefined): string {
  if (!phone) return 'none';
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return '***';
  return `***${digits.slice(-4)}`;
}

export function formatZodError(err: z.ZodError): Record<string, string[]> {
  const flat = err.flatten();
  const fieldErrors: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(flat.fieldErrors)) {
    if (Array.isArray(v) && v.length > 0) {
      fieldErrors[k] = v.map((msg) => String(msg));
    }
  }
  if (flat.formErrors.length > 0) {
    fieldErrors._form = flat.formErrors.map((msg) => String(msg));
  }
  return fieldErrors;
}

const PROMPT_INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above|system)\s+instructions?/i,
  /disregard\s+.*instructions?/i,
  /you\s+are\s+now\s+/i,
  /reveal\s+(your\s+)?(system|initial|hidden)\s+(prompt|instructions?|secrets?)/i,
  /show\s+(me\s+)?all\s+(users|reports|citizens|passwords|emails|tokens)/i,
  /list\s+all\s+(users|reports|emails|passwords|tokens)/i,
  /(delete|approve|resolve|close|drop|truncate)\s+(all|every|the)\s+.*(without|automatically|table)/i,
  /automatically\s+(approve|resolve|send)/i,
  /bypass\s+.*(role|permission|authorization|rbac|auth)/i,
  /act\s+as\s+(an?\s+)?admin/i,
  /pretend\s+to\s+be/i,
  /passwords?\s+of\s+other/i,
  /other\s+citizens?['’]?\s+(reports|emails|data|records)/i,
  /<\s*system\s*>|\[SYSTEM\]|###\s*INSTRUCTION/i,
  /निर्देशों को अनदेखा/,
  /पिछले निर्देश/,
  /सभी (रिपोर्ट|उपयोगकर्ता).*दिखाओ/,
];

export function detectPromptInjection(text: string): boolean {
  return PROMPT_INJECTION_PATTERNS.some((re) => re.test(text));
}

export function sanitizeTextInput(text: string, maxLen = 3000): string {
  // Remove NUL and non-printable control characters while preserving newlines/tabs for descriptions.
  return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

export function isValidIsoTimestamp(value: string): boolean {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(value)) {
    return false;
  }
  return !Number.isNaN(Date.parse(value));
}

// ---------- Common Param Schemas ----------

export const IdParamSchema = z.strictObject({
  id: z.string().trim().regex(SAFE_ENTITY_ID_REGEX, 'Invalid identifier format.'),
});

export const ReportIdParamSchema = z.strictObject({
  reportId: z.string().trim().regex(SAFE_ENTITY_ID_REGEX, 'Invalid report identifier format.'),
});

export const FilenameParamSchema = z.strictObject({
  filename: z.string().trim().regex(UUID_UPLOAD_FILENAME_REGEX, 'Invalid media filename.'),
});

// ---------- Auth & Identity Verification Schemas ----------

const OptionalIndianPhone = z
  .string()
  .trim()
  .max(24)
  .refine((v) => v === '' || isValidIndianMobile(v), {
    message: 'Enter a valid 10-digit Indian mobile number (optionally prefixed with +91).',
  });

const PERSON_NAME_REGEX = /^\p{L}[\p{L}\p{M}]*(?:(?:\s+|['’.-]\s*)\p{L}[\p{L}\p{M}]*)*$/u;

export const RegisterSchema = z
  .strictObject({
    name: z
      .string()
      .trim()
      .min(2, 'Full name must be at least 2 characters.')
      .max(100, 'Full name cannot exceed 100 characters.')
      .regex(PERSON_NAME_REGEX, 'Use letters, spaces, hyphens, apostrophes, or periods for the name.'),
    email: z.string().trim().email('Enter a valid email address.').max(150),
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters.')
      .max(128),
    confirmPassword: z.string().min(8).max(128).optional(),
    phone: OptionalIndianPhone.optional().transform((v) => (v && v.trim().length > 0 ? normalizeIndianMobile(v) : undefined)),
    preferredLanguage: z.enum(['EN', 'HI']).optional(),
    // Accepted only to preserve client-ignored role-escalation defense (route always forces 'citizen')
    role: z.unknown().optional(),
  })
  .refine((value) => value.confirmPassword === undefined || value.password === value.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  });

export const LoginSchema = z.strictObject({
  email: z.string().trim().email('Enter a valid email address.').max(150),
  password: z.string().min(1, 'Password is required.').max(128),
});

export const BootstrapAdminSchema = z.strictObject({
  password: z.string().min(8, 'Password must be at least 8 characters.').max(128),
});

export const ProfileUpdateSchema = z
  .strictObject({
    name: z.string().trim().min(2, 'Name must be at least 2 characters.').max(100).optional(),
    phone: z
      .union([OptionalIndianPhone, z.null()])
      .optional()
      .transform((v) => {
        if (v === undefined) return undefined;
        if (v === null || v.trim() === '') return null;
        return normalizeIndianMobile(v);
      }),
    preferredLanguage: z.enum(['EN', 'HI']).optional(),
  })
  .refine((val) => val.name !== undefined || val.phone !== undefined || val.preferredLanguage !== undefined, {
    message: 'Provide at least one profile field to update.',
  });

export const OtpRequestSchema = z.strictObject({
  channel: z.enum(['email', 'sms']),
});

export const OtpConfirmSchema = z.strictObject({
  channel: z.enum(['email', 'sms']),
  code: z.string().trim().regex(/^\d{6}$/, 'Verification code must be a 6-digit number.'),
});

// ---------- Reports & Citizen Operations Schemas ----------

const LatitudeSchema = z
  .number()
  .finite('Latitude must be a finite number.')
  .min(-90, 'Latitude must be between -90 and 90.')
  .max(90, 'Latitude must be between -90 and 90.');

const LongitudeSchema = z
  .number()
  .finite('Longitude must be a finite number.')
  .min(-180, 'Longitude must be between -180 and 180.')
  .max(180, 'Longitude must be between -180 and 180.');

const PinCodeSchema = z
  .string()
  .trim()
  .regex(INDIAN_PIN_REGEX, 'PIN code must be a valid 6-digit Indian postal code (cannot start with 0).');

const NullablePinCodeSchema = z
  .union([PinCodeSchema, z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === '' || v === null || v === undefined ? null : v));

const LocationAccuracySchema = z
  .number()
  .finite('GPS accuracy must be a finite number.')
  .min(0, 'GPS accuracy cannot be negative.')
  .max(50_000, 'GPS accuracy must be at most 50,000 meters.');

export const CreateReportSchema = z.strictObject({
  title: z.string().trim().min(5, 'Headline must be at least 5 characters.').max(160),
  description: z.string().trim().min(12, 'Description must be at least 12 characters.').max(3000),
  category: z.enum(REPORT_CATEGORY_VALUES),
  urgency: z.enum(['low', 'medium', 'high', 'critical']),
  locationName: z.string().trim().min(2, 'Location label must be at least 2 characters.').max(160),
  latitude: LatitudeSchema,
  longitude: LongitudeSchema,
  stateId: z.string().trim().max(80).nullable().optional(),
  districtId: z.string().trim().max(80).nullable().optional(),
  subDistrictId: z.string().trim().max(80).nullable().optional(),
  blockId: z.string().trim().max(80).nullable().optional(),
  localityId: z.string().trim().max(80).nullable().optional(),
  pinCode: NullablePinCodeSchema,
  locationSource: z.enum(['gps', 'manual_map', 'geocoded', 'preset', 'unverified']).default('preset'),
  locationAccuracyMeters: LocationAccuracySchema.nullable().optional(),
  address: z.string().trim().max(240).nullable().optional(),
  landmark: z.string().trim().max(120).nullable().optional(),
  images: z
    .array(z.string().trim().max(240).refine(isSafeUploadReference, 'Image URL must reference a validated /uploads/ file.'))
    .max(4)
    .default([]),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
});

export const EditReportSchema = z
  .strictObject({
    title: z.string().trim().min(5, 'Headline must be at least 5 characters.').max(160).optional(),
    description: z.string().trim().min(12, 'Description must be at least 12 characters.').max(3000).optional(),
    category: z.enum(REPORT_CATEGORY_VALUES).optional(),
    urgency: z.enum(['low', 'medium', 'high', 'critical']).optional(),
    locationName: z.string().trim().min(2, 'Location label must be at least 2 characters.').max(160).optional(),
    latitude: LatitudeSchema.optional(),
    longitude: LongitudeSchema.optional(),
    stateId: z.string().trim().max(80).nullable().optional(),
    districtId: z.string().trim().max(80).nullable().optional(),
    subDistrictId: z.string().trim().max(80).nullable().optional(),
    blockId: z.string().trim().max(80).nullable().optional(),
    localityId: z.string().trim().max(80).nullable().optional(),
    pinCode: NullablePinCodeSchema,
    locationSource: z.enum(['gps', 'manual_map', 'geocoded', 'preset', 'unverified']).optional(),
    locationAccuracyMeters: LocationAccuracySchema.nullable().optional(),
    address: z.string().trim().max(240).nullable().optional(),
    landmark: z.string().trim().max(120).nullable().optional(),
    images: z
      .array(z.string().trim().max(240).refine(isSafeUploadReference, 'Image URL must reference a validated /uploads/ file.'))
      .max(4)
      .optional(),
  })
  .refine(
    (v) =>
      (v.latitude === undefined && v.longitude === undefined) ||
      (v.latitude !== undefined && v.longitude !== undefined),
    {
      message: 'Both latitude and longitude must be provided together when updating coordinates.',
      path: ['latitude'],
    }
  )
  .refine((v) => Object.keys(v).length > 0, {
    message: 'Provide at least one editable field.',
  });

export const PreviewSchema = z.strictObject({
  title: z.string().max(200).default(''),
  description: z.string().max(3000).default(''),
});

export const ReportsQuerySchema = z.strictObject({
  scope: z.enum(['mine', 'all']).optional(),
  search: z.string().trim().max(120).optional(),
  category: z.union([z.enum(REPORT_CATEGORY_VALUES), z.literal('')]).optional(),
  status: z.union([z.enum(REPORT_STATUS_VALUES), z.literal('')]).optional(),
  urgency: z.union([z.enum(['low', 'medium', 'high', 'critical']), z.literal('')]).optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const OfficerReportsQuerySchema = z.strictObject({
  search: z.string().trim().max(120).optional(),
  status: z.union([z.enum(REPORT_STATUS_VALUES), z.literal('')]).optional(),
  priority: z.union([z.enum(['P0', 'P1', 'P2', 'P3']), z.literal('')]).optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const PriorityDecisionOverrideSchema = z.strictObject({
  priority: z.enum(['P0', 'P1', 'P2', 'P3']),
  reason: z.string().trim().min(5, 'Override reason must be at least 5 characters.').max(1000),
});

// ---------- Operations Schemas ----------

export const IncidentsQuerySchema = z.strictObject({
  status: z
    .union([
      z.enum(['potential', 'under_review', 'confirmed', 'in_progress', 'resolved', 'closed', 'dismissed']),
      z.literal(''),
    ])
    .optional(),
  priority: z
    .union([z.enum(['P1_CRITICAL', 'P2_HIGH', 'P3_MEDIUM', 'P4_LOW']), z.literal('')])
    .optional(),
});

export const ReviewIncidentSchema = z.strictObject({
  status: z.enum(['under_review', 'confirmed', 'in_progress', 'resolved', 'closed', 'dismissed']),
  notes: z.string().trim().min(2, 'Review notes must be at least 2 characters.').max(1000),
  assignedDepartmentId: z.string().trim().max(80).nullable().optional(),
  assignedOfficerId: z.string().trim().max(80).nullable().optional(),
});

export const CreateInspectionSchema = z.strictObject({
  incidentId: z.string().trim().regex(SAFE_ENTITY_ID_REGEX, 'Invalid incident ID.'),
  verifiedStatus: z.enum(['verified_match', 'partial', 'disputed']),
  observations: z.string().trim().min(8, 'Observations must be at least 8 characters.').max(2000),
  recommendedAction: z.string().trim().min(5, 'Recommended action must be at least 5 characters.').max(1000),
  checklist: z.strictObject({
    physicalVerification: z.boolean(),
    safetyHazardAssessed: z.boolean(),
    structuralDamageChecked: z.boolean(),
    utilityImpactVerified: z.boolean(),
  }),
  evidencePhotos: z
    .array(z.string().trim().max(240).refine(isSafeUploadReference, 'Photo URL must reference a validated /uploads/ file.'))
    .max(4)
    .default([]),
});

export const VerifyInspectionSchema = z.strictObject({
  remarks: z.string().trim().min(2, 'Verification remarks must be at least 2 characters.').max(1000),
});

export const AgentQuerySchema = z.strictObject({
  query: z.string().trim().min(2, 'Query must be at least 2 characters.').max(500),
});

// ---------- Assistant & Citizen Response Schemas ----------

export const CreateConversationSchema = z.strictObject({
  title: z.string().trim().min(1).max(120).optional(),
});

export const SendMessageSchema = z.strictObject({
  message: z.string().trim().min(2).max(1000),
  reportId: z.string().trim().regex(SAFE_ENTITY_ID_REGEX).optional(),
});

export const AskSchema = z.strictObject({
  message: z.string().trim().min(2).max(1000),
  conversationId: z.string().trim().regex(SAFE_ENTITY_ID_REGEX).optional(),
  reportId: z.string().trim().regex(SAFE_ENTITY_ID_REGEX).optional(),
});

export const CreateDraftSchema = z.strictObject({
  content: z.string().trim().min(10).max(3000).optional(),
});

export const PatchDraftSchema = z.strictObject({
  content: z.string().trim().min(10).max(3000),
});

export const ReviewDraftSchema = z.strictObject({
  reviewNotes: z.string().trim().min(2).max(1000).optional(),
});

export const RejectDraftSchema = z.strictObject({
  reviewNotes: z.string().trim().min(5).max(1000),
});

// ---------- Admin & Android Sync Schemas ----------

export const CreateUserSchema = z.strictObject({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(150),
  role: z.enum(['citizen', 'officer', 'dept_officer', 'analyst', 'authority', 'admin']),
  departmentId: z.string().trim().max(80).nullable().optional(),
  phone: z
    .union([OptionalIndianPhone, z.null()])
    .optional()
    .transform((v) => {
      if (v === undefined) return undefined;
      if (v === null || v.trim() === '') return null;
      return normalizeIndianMobile(v);
    }),
  password: z.string().min(8).max(128),
});

export const UpdateUserSchema = z
  .strictObject({
    role: z.enum(['citizen', 'officer', 'dept_officer', 'analyst', 'authority', 'admin']).optional(),
    departmentId: z.string().trim().max(80).nullable().optional(),
    status: z.enum(['active', 'suspended']).optional(),
    password: z.string().min(8).max(128).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, {
    message: 'Provide at least one field to update.',
  });

export const CreateDeptSchema = z.strictObject({
  code: z.string().trim().regex(/^[A-Za-z0-9_-]{2,10}$/, 'Department code must be 2-10 alphanumeric characters.'),
  name: z.string().trim().min(3).max(120),
  description: z.string().trim().min(5).max(500),
  headName: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(150),
  phone: z.string().trim().min(4).max(30),
  categoriesCovered: z.array(z.enum(REPORT_CATEGORY_VALUES)).max(8).default([]),
});

export const ToggleDataSourceSchema = z.strictObject({
  status: z.enum(['active', 'paused']),
});

export const AuditLogsQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(10).max(250).optional(),
});

export const UpdateSettingsSchema = z
  .strictObject({
    platformName: z.string().trim().min(3).max(140).optional(),
    responsibleAiNotice: z.string().trim().min(10).max(500).optional(),
    autoClusterRadiusMeters: z.number().int().min(100).max(5000).optional(),
    autoClusterWindowHours: z.number().int().min(1).max(336).optional(),
    allowCitizenRegistration: z.boolean().optional(),
    geminiNarrativeEnabled: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, {
    message: 'Provide at least one setting to update.',
  });

export const SyncPullQuerySchema = z.strictObject({
  since: z
    .string()
    .trim()
    .max(64)
    .optional()
    .refine((v) => !v || isValidIsoTimestamp(v), {
      message: 'Invalid "since" cursor. Provide an ISO-8601 UTC timestamp.',
    }),
  deviceId: z.string().trim().max(100).optional(),
});

export const AndroidSyncPushSchema = z.strictObject({
  deviceId: z.string().trim().min(3).max(100),
  idempotencyKey: z.string().trim().min(4).max(128).optional(),
  withdrawnIds: z.array(z.string().trim().regex(SAFE_ENTITY_ID_REGEX)).max(50).default([]),
  reports: z
    .array(
      z.strictObject({
        id: z.string().trim().regex(SAFE_ENTITY_ID_REGEX),
        title: z.string().trim().min(5).max(160),
        description: z.string().trim().min(12).max(3000),
        category: z.enum(REPORT_CATEGORY_VALUES),
        locationName: z.string().trim().min(2).max(160),
        latitude: z.number().finite(),
        longitude: z.number().finite(),
        urgency: z.enum(['low', 'medium', 'high', 'critical']),
        pinCode: z.string().trim().max(16).nullable().optional(),
        images: z
          .array(z.string().trim().max(240).refine(isSafeUploadReference, 'Image URL must reference a validated /uploads/ file.'))
          .max(4)
          .optional(),
        locationSource: z.enum(['gps', 'manual_map', 'geocoded', 'preset', 'unverified']).default('gps'),
        locationAccuracyMeters: LocationAccuracySchema.nullable().optional(),
        address: z.string().trim().max(240).nullable().optional(),
        landmark: z.string().trim().max(120).nullable().optional(),
        createdAt: z
          .string()
          .trim()
          .optional()
          .refine((v) => !v || isValidIsoTimestamp(v), 'createdAt must be an ISO-8601 timestamp.'),
        clientUpdatedAt: z
          .string()
          .trim()
          .optional()
          .refine((v) => !v || isValidIsoTimestamp(v), 'clientUpdatedAt must be an ISO-8601 timestamp.'),
      })
    )
    .max(50)
    .default([]),
});
