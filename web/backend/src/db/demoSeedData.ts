import type { Report, User } from '../models/types.js';

export function createDemoSeedData(now: string): { users: User[]; reports: Report[] } {
  const contributors = [
    { id: 'USR-DEMO-CIT-01', name: 'Demo Citizen One', email: 'demo.citizen.one@example.test' },
    { id: 'USR-DEMO-CIT-02', name: 'Demo Citizen Two', email: 'demo.citizen.two@example.test' },
    { id: 'USR-DEMO-CIT-03', name: 'Demo Citizen Three', email: 'demo.citizen.three@example.test' },
    { id: 'USR-DEMO-CIT-04', name: 'Demo Citizen Four', email: 'demo.citizen.four@example.test' },
  ];

  const users: User[] = contributors.map((contributor) => ({
    ...contributor,
    role: 'citizen',
    departmentId: null,
    departmentName: null,
    phone: null,
    status: 'active',
    emailVerified: true,
    phoneVerified: false,
    preferredLanguage: 'EN',
    createdAt: now,
    updatedAt: now,
  }));

  const reportDetails = [
    {
      title: 'Loose handrail at the Fictional Demo Plaza west steps',
      description:
        'The west-step handrail shifts when held and needs a structural safety review. Several visitors use these steps, so please inspect the fixings.',
      latitude: 21.1231,
      longitude: 78.1231,
      urgency: 'high',
    },
    {
      title: 'Cracked canopy support at Fictional Demo Plaza',
      description:
        'A support beside the north canopy has a visible crack and needs a structural safety inspection. People walk beneath this support each day.',
      latitude: 21.1233,
      longitude: 78.1232,
      urgency: 'medium',
    },
    {
      title: 'Raised paving slab on the Fictional Demo Plaza east path',
      description:
        'One slab along the east public path is lifting from its base and should receive a structural safety review. The uneven edge is a trip concern.',
      latitude: 21.1234,
      longitude: 78.1229,
      urgency: 'medium',
    },
    {
      title: 'Leaning barrier beside the Fictional Demo Plaza courtyard',
      description:
        'The courtyard barrier has started to lean toward the walkway and requires a structural safety inspection. Please check the loose lower anchors.',
      latitude: 21.123,
      longitude: 78.1228,
      urgency: 'high',
    },
  ] as const;

  const reports: Report[] = reportDetails.map((detail, index) => {
    const contributor = contributors[index];
    return {
      id: `REP-DEMO-HOTSPOT-${String(index + 1).padStart(3, '0')}`,
      title: detail.title,
      description: detail.description,
      category: 'Structural Safety',
      subcategory: null,
      locationName: 'Fictional Demo Plaza',
      latitude: detail.latitude,
      longitude: detail.longitude,
      citizenId: contributor.id,
      citizenName: contributor.name,
      citizenEmail: contributor.email,
      status: 'submitted',
      urgency: detail.urgency,
      incidentId: null,
      images: [],
      stateId: null,
      districtId: null,
      subDistrictId: null,
      blockId: null,
      localityId: null,
      pinCode: null,
      locationSource: 'manual_map',
      locationAccuracyMeters: null,
      address: null,
      landmark: null,
      geographicConfidence: 0.55,
      evidenceConfidence: 0.6,
      dataIntegrityStatus: 'partial',
      createdAt: now,
      updatedAt: now,
    };
  });

  return { users, reports };
}
