import type { ExtractedEntities, ReportCategory, UrgencyLevel } from '../models/types.js';
import type { TfIdfVectorizer } from './tfidf.js';

export interface CategoryScore {
  category: ReportCategory;
  score: number;
}

export interface ClassificationResult {
  predictedCategory: ReportCategory;
  confidence: number;
  allScores: CategoryScore[];
  topScore: number;
  secondScore: number;
  scoreGap: number;
  disambiguationApplied: string[];
}

const CATEGORY_PROFILES: Array<{ category: ReportCategory; terms: string[]; weight: number }> = [
  {
    category: 'Water & Drainage',
    terms: ['water', 'drain', 'drainage', 'sewer', 'sewage', 'flooding', 'flood', 'overflow', 'pipe', 'leakage', 'leak', 'clogged', 'blocked', 'gutter', 'culvert', 'stormwater', 'manhole', 'stagnant', 'puddle', 'contamination'],
    weight: 1.2,
  },
  {
    category: 'Roads & Traffic',
    terms: ['road', 'traffic', 'pothole', 'signal', 'light', 'jam', 'congestion', 'asphalt', 'divider', 'sidewalk', 'speed', 'breaker', 'vehicle', 'accident', 'pedestrian', 'crossing', 'lane', 'intersection', 'surface', 'crater'],
    weight: 1.0,
  },
  {
    category: 'Public Sanitation',
    terms: ['garbage', 'waste', 'trash', 'dump', 'dumping', 'bin', 'litter', 'smell', 'odor', 'stench', 'debris', 'sanitary', 'cleanliness', 'sweeping', 'overflowing', 'rotting', 'plastic', 'refuse', 'spillage'],
    weight: 1.3,
  },
  {
    category: 'Power & Lighting',
    terms: ['power', 'electricity', 'wire', 'cable', 'transformer', 'pole', 'blackout', 'outage', 'streetlight', 'lamp', 'dark', 'sparking', 'hanging', 'voltage', 'meter', 'grid', 'current', 'shock'],
    weight: 1.1,
  },
  {
    category: 'Parks & Environment',
    terms: ['tree', 'branch', 'fallen', 'park', 'grass', 'bench', 'playground', 'garden', 'pruning', 'overgrown', 'foliage', 'greenery', 'plant', 'lake', 'pond', 'birds', 'wildlife'],
    weight: 0.9,
  },
  {
    category: 'Structural Safety',
    terms: ['building', 'wall', 'crack', 'collapse', 'ceiling', 'bridge', 'railing', 'scaffolding', 'pillar', 'structure', 'hazardous', 'dilapidated', 'unstable', 'brick', 'concrete', 'foundation'],
    weight: 1.2,
  },
  {
    category: 'Public Health',
    terms: ['mosquito', 'breeding', 'disease', 'dengue', 'malaria', 'rodent', 'rat', 'infestation', 'stray', 'dog', 'bite', 'dead', 'animal', 'hygiene', 'hazardous', 'medical', 'waste'],
    weight: 1.0,
  },
  {
    category: 'Noise & Disturbance',
    terms: ['noise', 'loudspeaker', 'music', 'sound', 'decibel', 'construction', 'night', 'disturbance', 'generator', 'honking', 'nuisance', 'industrial'],
    weight: 0.8,
  },
];

const KNOWN_INFRASTRUCTURE = [
  'drain', 'drainage', 'storm drain', 'sewer', 'manhole', 'culvert', 'pipe', 'water pipe',
  'traffic light', 'traffic signal', 'sidewalk', 'pavement', 'footpath', 'speed bump',
  'transformer', 'electric pole', 'streetlight', 'power line', 'wire', 'cable',
  'transformer box', 'garbage bin', 'waste container', 'bridge', 'overpass', 'flyover',
  'building wall', 'compound wall', 'railing', 'water tanker', 'pipeline', 'substation',
  'live wire', 'sparking wire',
];

const KNOWN_LOCATIONS = [
  'sector 4 market', 'sector 4', 'sector 7', 'sector 12', 'west boulevard',
  'north industrial park', 'river road', 'riverfront', 'central plaza', 'railway road',
  'station square', 'green park avenue', 'hospital road', 'metro station',
  'commercial hub', 'old city gate', 'ring road junction', 'school road',
  'civic center', 'sub-city sector 9',
];

const INFRASTRUCTURE_EXCLUSIONS = new Set(['road', 'street', 'highway', 'lane']);

const HINDI_INFRASTRUCTURE_TERMS: Record<string, string> = {
  'नाली': 'drain', 'नाला': 'drain', 'गटर': 'gutter', 'सीवर': 'sewer',
  'पुल': 'bridge', 'सड़क': 'road', 'फुटपाथ': 'footpath', 'चौराहा': 'intersection', 'बाजार': 'market',
};

const HINDI_LOCATION_TERMS: Record<string, string> = {
  'गली': 'street', 'मोहल्ला': 'neighborhood', 'चौक': 'square', 'पार्क': 'park',
  'स्कूल': 'school', 'अस्पताल': 'hospital', 'बाजार': 'market',
};

const HINDI_HAZARD_TERMS: Record<string, string> = {
  'बाढ़': 'flooding', 'दरार': 'crack', 'ढहना': 'collapse', 'जलभराव': 'waterlogging',
  'गंदगी': 'dirt', 'कूड़ा': 'garbage', 'कचरा': 'waste',
};

const HINDI_CLASSIFICATION_TERMS: Record<string, string> = {
  'नाली': 'drain', 'नाला': 'drain', 'सीवर': 'sewer sewage', 'पानी': 'water',
  'जलभराव': 'flooding waterlogging', 'बाढ़': 'flooding', 'रिसाव': 'leak',
  'पाइप': 'pipe', 'गटर': 'gutter', 'सड़क': 'road', 'गड्ढा': 'pothole',
  'यातायात': 'traffic', 'जाम': 'congestion traffic', 'कूड़ा': 'garbage waste',
  'कचरा': 'garbage waste', 'कूड़ेदान': 'bin', 'गंदगी': 'dirt sanitation',
  'सफाई': 'cleanliness', 'बदबू': 'odor smell', 'बिजली': 'electricity power',
  'तार': 'wire cable', 'खंभा': 'pole', 'स्ट्रीटलाइट': 'streetlight',
  'अंधेरा': 'dark streetlight', 'चिंगारी': 'sparking', 'पेड़': 'tree',
  'शाखा': 'branch', 'पार्क': 'park', 'घास': 'grass', 'बगीचा': 'garden',
  'इमारत': 'building', 'दीवार': 'wall', 'दरार': 'crack', 'पुल': 'bridge',
  'ढहना': 'collapse', 'मच्छर': 'mosquito', 'बीमारी': 'disease', 'डेंगू': 'dengue',
  'मलेरिया': 'malaria', 'चूहा': 'rat rodent', 'कुत्ता': 'dog', 'शोर': 'noise',
  'लाउडस्पीकर': 'loudspeaker', 'संगीत': 'music', 'तेज आवाज': 'loud noise',
  'खुला मैनहोल': 'open manhole', 'जीवित तार': 'live wire',
  'गैस रिसाव': 'gas leak', 'गंभीर चोट': 'severe injury',
};

function addHindiClassificationTerms(text: string): string {
  const aliases = new Set(
    Object.entries(HINDI_CLASSIFICATION_TERMS)
      .filter(([hindi]) => text.includes(hindi))
      .map(([, english]) => english)
  );
  return aliases.size > 0 ? `${text} ${Array.from(aliases).join(' ')}` : text;
}

const HAZARD_TERMS = [
  'flooding', 'deep water', 'stalled vehicle', 'open manhole', 'live wire',
  'electric shock hazard', 'sparking wire', 'gas smell', 'building collapse',
  'deep pothole', 'severe accident risk', 'falling tree', 'structural crack',
  'uncontrolled sewage', 'chemical smell', 'toxic waste', 'blocked emergency route',
];

const TEMPORAL_PATTERNS = [
  'today', 'yesterday', 'this morning', 'last night', 'since morning',
  'past 2 hours', 'past 3 days', 'continuous', 'every monsoon', 'heavy rain',
  'peak hours', 'night time',
];

const GARBAGE_REGEX = /garbage|waste|trash|refuse|dump|bin|litter|spillage/;
const ANIMAL_REGEX = /stray|dog|rodent|rat|animal|carcass|infestation/;
const DRAIN_REGEX = /sewer|sewage|drain|drainage|clogged|blocked|culvert/;
const HEALTH_REGEX = /disease|dengue|malaria|outbreak|epidemic/;

export function classifyReport(
  vectorizer: TfIdfVectorizer,
  text: string,
  declaredCategory: ReportCategory | null = null
): ClassificationResult {
  const normalizedText = addHindiClassificationTerms(text);
  const docVec = vectorizer.transform(normalizedText);
  const scores: CategoryScore[] = CATEGORY_PROFILES.map((profile) => {
    const profileVec = vectorizer.transform(profile.terms.join(' '));
    const rawSim = vectorizer.cosineSimilarity(docVec, profileVec);
    return { category: profile.category, score: rawSim * profile.weight };
  }).sort((a, b) => b.score - a.score);

  const topScore = scores[0].score;
  const secondScore = scores[1]?.score ?? 0;
  const scoreGap = topScore - secondScore;

  const disambiguationApplied: string[] = [];
  let top = scores[0];
  let confidenceAdj = 0;
  const lower = normalizedText.toLowerCase();

  if (GARBAGE_REGEX.test(lower) && ANIMAL_REGEX.test(lower)) {
    const match = scores.find((s) => s.category === 'Public Sanitation');
    if (match) {
      top = match;
      confidenceAdj += 0.05;
      disambiguationApplied.push('Garbage/waste terms combined with animal terms indicate Public Sanitation, not Public Health.');
    }
  }

  if (DRAIN_REGEX.test(lower) && HEALTH_REGEX.test(lower)) {
    const match = scores.find((s) => s.category === 'Water & Drainage');
    if (match) {
      top = match;
      confidenceAdj += 0.03;
      disambiguationApplied.push('Drainage/sewer terms combined with disease terms indicate Water & Drainage infrastructure issue.');
    }
  }

  if (declaredCategory) {
    const declaredMatch = scores.find((s) => s.category === declaredCategory);
    if (declaredMatch && declaredMatch.score > 0.15) {
      top = declaredMatch;
      confidenceAdj += 0.1;
      disambiguationApplied.push(`Declared category '${declaredCategory}' retained with supporting signal.`);
    }
  }

  const gapConfidence = Math.min(0.9, Math.max(0.5, 0.5 + scoreGap * 2.0));
  const confidence = Math.min(0.96, Math.max(0.5, gapConfidence + confidenceAdj));

  return {
    predictedCategory: top.category,
    confidence: Math.round(confidence * 100) / 100,
    allScores: scores.map((s) => ({ ...s, score: Math.round(s.score * 1000) / 1000 })),
    topScore: Math.round(topScore * 1000) / 1000,
    secondScore: Math.round(secondScore * 1000) / 1000,
    scoreGap: Math.round(scoreGap * 1000) / 1000,
    disambiguationApplied,
  };
}

export function extractEntities(text: string): ExtractedEntities {
  const lower = text
    .toLowerCase()
    .replace(/[\u200B\u200C\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const locations = new Set<string>();
  for (const loc of KNOWN_LOCATIONS) {
    if (lower.includes(loc)) {
      locations.add(
        loc
          .split(' ')
          .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
          .join(' ')
      );
    }
  }
  for (const [hiTerm, enTerm] of Object.entries(HINDI_LOCATION_TERMS)) {
    if (text.includes(hiTerm) || lower.includes(enTerm)) locations.add(enTerm);
  }

  const infrastructure = new Set<string>();
  for (const inf of KNOWN_INFRASTRUCTURE) {
    const infLower = inf.toLowerCase();
    if (lower.includes(infLower)) {
      if (INFRASTRUCTURE_EXCLUSIONS.has(infLower)) {
        const phrases = [
          `${infLower} light`, `${infLower} signal`, `${infLower} surface`, `${infLower} divider`,
          `${infLower} junction`, `${infLower} block`, `main ${infLower}`, `${infLower} side`,
        ];
        if (!phrases.some((p) => lower.includes(p))) continue;
      }
      infrastructure.add(inf);
    }
  }
  for (const [hiTerm, enTerm] of Object.entries(HINDI_INFRASTRUCTURE_TERMS)) {
    if (text.includes(hiTerm)) infrastructure.add(enTerm);
  }

  const hazards = new Set<string>();
  for (const haz of HAZARD_TERMS) {
    if (lower.includes(haz)) hazards.add(haz);
  }
  for (const [hiTerm, enTerm] of Object.entries(HINDI_HAZARD_TERMS)) {
    if (text.includes(hiTerm)) hazards.add(enTerm);
  }

  const temporal = new Set<string>();
  for (const temp of TEMPORAL_PATTERNS) {
    if (lower.includes(temp)) temporal.add(temp);
  }

  return {
    locations: Array.from(locations),
    infrastructure: Array.from(infrastructure),
    hazards: Array.from(hazards),
    temporal: Array.from(temporal),
  };
}

export function determineSeverity(text: string, urgencyDeclared: UrgencyLevel | null = null): UrgencyLevel {
  const lower = addHindiClassificationTerms(text).toLowerCase();
  const criticalKeywords = ['live wire', 'collapse', 'sparking', 'gas leak', 'gas smell', 'major flood', 'electrocution', 'severe injury', 'blocked ambulance'];
  const highKeywords = ['flooded road', 'submerged', 'stalled vehicle', 'open manhole', 'burst pipe', 'overflowing sewage', 'heavy congestion', 'fallen tree blocking'];
  const mediumKeywords = ['pothole', 'broken light', 'garbage piled', 'water logging', 'slow traffic', 'foul smell'];

  if (criticalKeywords.some((k) => lower.includes(k))) return 'critical';
  if (highKeywords.some((k) => lower.includes(k))) return 'high';
  if (urgencyDeclared === 'critical') return 'critical';
  if (urgencyDeclared === 'high') return 'high';
  if (mediumKeywords.some((k) => lower.includes(k))) return 'medium';

  return urgencyDeclared ?? 'low';
}
