import type {
  AdminLocality,
  CivicEscalationLevel,
  CivicScheme,
  IndiaCivicIntelligence,
  ReportCategory,
  UlbType,
  UrgencyLevel,
} from '../models/types.js';

const PIN_REGEX = /^[1-9][0-9]{5}$/;

const URGENCY_RANK: Record<UrgencyLevel, number> = {
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

export const CIVIC_SCHEMES: CivicScheme[] = [
  {
    id: 'SCHEME-SBM',
    code: 'SBM',
    name: 'Swachh Bharat Mission',
    fullName: 'Swachh Bharat Abhiyan (Clean India Mission)',
    ministry: 'Ministry of Housing and Urban Affairs (MoHUA)',
    description: 'Nation-wide campaign for solid waste management, sanitation, and public cleanliness.',
    applicableCategories: ['Public Sanitation', 'Public Health'],
    helpline: '1800-180-1234',
  },
  {
    id: 'SCHEME-JJM',
    code: 'JJM',
    name: 'Jal Jeevan Mission',
    fullName: 'Jal Jeevan Mission (Har Ghar Jal)',
    ministry: 'Ministry of Jal Shakti',
    description: 'Safe and adequate drinking water infrastructure and supply network upkeep.',
    applicableCategories: ['Water & Drainage'],
    helpline: '1800-180-1234',
  },
  {
    id: 'SCHEME-AMRUT',
    code: 'AMRUT',
    name: 'AMRUT 2.0',
    fullName: 'Atal Mission for Rejuvenation and Urban Transformation',
    ministry: 'Ministry of Housing and Urban Affairs (MoHUA)',
    description: 'Water supply, sewerage, stormwater drains, green spaces, and non-motorized urban transit.',
    applicableCategories: ['Water & Drainage', 'Roads & Traffic', 'Parks & Environment'],
    helpline: '1800-180-1234',
  },
  {
    id: 'SCHEME-SCM',
    code: 'SCM',
    name: 'Smart Cities Mission',
    fullName: 'Smart Cities Mission',
    ministry: 'Ministry of Housing and Urban Affairs (MoHUA)',
    description: 'Core urban infrastructure, smart streetlighting, mobility, and clean civic solutions.',
    applicableCategories: ['Roads & Traffic', 'Power & Lighting', 'Public Sanitation'],
    helpline: '1800-180-1234',
  },
  {
    id: 'SCHEME-PMAY',
    code: 'PMAY',
    name: 'Pradhan Mantri Awas Yojana',
    fullName: 'Pradhan Mantri Awas Yojana (Urban Structural Resilience)',
    ministry: 'Ministry of Housing and Urban Affairs (MoHUA)',
    description: 'Safe urban housing and structural civic safety standards.',
    applicableCategories: ['Structural Safety'],
    helpline: '1800-180-1234',
  },
  {
    id: 'SCHEME-ABHA',
    code: 'ABHA',
    name: 'Ayushman Bharat Digital Health',
    fullName: 'Ayushman Bharat Health Mission',
    ministry: 'Ministry of Health and Family Welfare',
    description: 'Public health surveillance, vector control coordination, and community health access.',
    applicableCategories: ['Public Health'],
    helpline: '1800-180-1234',
  },
];

export const ESCALATION_MATRIX: CivicEscalationLevel[] = [
  {
    level: 'ward_officer',
    title: 'Ward Officer / Sanitary Inspector',
    description: 'First point of contact for ward-level civic issues (garbage, streetlights, local drains).',
    appliesTo: ['Public Sanitation', 'Power & Lighting', 'Water & Drainage', 'Noise & Disturbance'],
    minSeverity: 'low',
    contactRole: 'Ward Officer',
    typicalResponseTimeHours: 24,
    order: 1,
  },
  {
    level: 'corporator',
    title: 'Corporator / Ward Councillor',
    description: 'Elected ward representative who escalates unresolved issues to municipal commissioner.',
    appliesTo: ['Public Sanitation', 'Roads & Traffic', 'Water & Drainage', 'Parks & Environment'],
    minSeverity: 'medium',
    contactRole: 'Corporator',
    typicalResponseTimeHours: 48,
    order: 2,
  },
  {
    level: 'municipal_commissioner',
    title: 'Municipal Commissioner / Chief Officer',
    description: 'Head of Urban Local Body; final authority for ULB-level civic issues.',
    appliesTo: ['Water & Drainage', 'Roads & Traffic', 'Public Sanitation', 'Power & Lighting', 'Structural Safety'],
    minSeverity: 'high',
    contactRole: 'Municipal Commissioner',
    typicalResponseTimeHours: 72,
    order: 3,
  },
  {
    level: 'district_collector',
    title: 'District Collector / District Magistrate',
    description: 'District administrative head; intervenes when ULB action is insufficient.',
    appliesTo: ['Structural Safety', 'Public Health', 'Water & Drainage', 'Roads & Traffic'],
    minSeverity: 'critical',
    contactRole: 'District Collector',
    typicalResponseTimeHours: 96,
    order: 4,
  },
  {
    level: 'state_secretary',
    title: 'State Secretary (Urban / Rural Development)',
    description: 'State department secretary; cross-district and policy-level escalation.',
    appliesTo: ['Water & Drainage', 'Roads & Traffic', 'Public Health'],
    minSeverity: 'critical',
    contactRole: 'Principal Secretary',
    typicalResponseTimeHours: 120,
    order: 5,
  },
];

export function isValidPinCode(pin: string | null | undefined): boolean {
  return Boolean(pin && PIN_REGEX.test(pin.trim()));
}

export function getSchemesForCategory(category: ReportCategory): CivicScheme[] {
  return CIVIC_SCHEMES.filter((s) => s.applicableCategories.includes(category));
}

export function getEscalationPath(category: ReportCategory, severity: UrgencyLevel): CivicEscalationLevel[] {
  return ESCALATION_MATRIX
    .filter((l) => l.appliesTo.includes(category) && URGENCY_RANK[l.minSeverity] <= URGENCY_RANK[severity])
    .sort((a, b) => a.order - b.order);
}

export function determineUlbType(localityName: string): UlbType {
  const lower = localityName.toLowerCase();
  const metros = ['mumbai', 'delhi', 'bangalore', 'bengaluru', 'chennai', 'kolkata', 'hyderabad', 'pune', 'ahmedabad', 'lucknow'];
  return metros.some((m) => lower.includes(m))
    ? 'Municipal Corporation (Nagar Nigam)'
    : 'Nagar Panchayat';
}

export function generateIndiaCivicIntelligence(params: {
  reportId: string;
  category: ReportCategory;
  severity: UrgencyLevel;
  locationName: string;
  pinCode: string | null;
  localities: AdminLocality[];
}): IndiaCivicIntelligence {
  const schemes = getSchemesForCategory(params.category);
  const path = getEscalationPath(params.category, params.severity);
  const pinMatch = isValidPinCode(params.pinCode)
    ? params.localities.find((l) => l.pinCode === params.pinCode?.trim()) ?? null
    : null;
  const ulbType = determineUlbType(pinMatch?.name ?? params.locationName);

  return {
    reportId: params.reportId,
    category: params.category,
    applicableSchemes: schemes,
    primaryScheme: schemes[0] ?? null,
    ulbType,
    escalationPath: path,
    recommendedAuthority: path[0]?.contactRole ?? 'Municipal Commissioner',
    pinMatchedLocalityName: pinMatch?.name ?? null,
    confidence: schemes.length > 0 && path.length > 0 ? 0.9 : 0.6,
  };
}
