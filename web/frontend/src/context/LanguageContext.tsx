import React, { createContext, useContext, useState } from 'react';
import type { AppLanguage, UserRole } from '../types';

const TRANSLATIONS: Record<string, { EN: string; HI: string }> = {
  'brand.subtitle': {
    EN: 'Smart Community Intelligence Platform',
    HI: 'स्मार्ट कम्युनिटी इंटेलिजेंस प्लेटफॉर्म',
  },
  'hero.headline': {
    EN: 'Smarter Communities. Faster Action.',
    HI: 'स्मार्ट समुदाय। त्वरित कार्रवाई।',
  },
  'hero.subtext': {
    EN: 'Report local infrastructure observations with verified location context. SCIP classifies, clusters, and routes priorities to accountable municipal officers with human oversight.',
    HI: 'सत्यापित स्थान विवरण के साथ नागरिक समस्याएं दर्ज करें। SCIP मानव समीक्षा के साथ समस्याओं का विश्लेषण कर संबंधित विभागों तक पहुंचाता है।',
  },
  'cta.report': { EN: 'Report an Issue', HI: 'समस्या दर्ज करें' },
  'cta.track': { EN: 'Track a Report', HI: 'रिपोर्ट ट्रैक करें' },
  'nav.home': { EN: 'Home', HI: 'होम' },
  'nav.about': { EN: 'About', HI: 'परिचय' },
  'nav.how': { EN: 'How It Works', HI: 'कार्यप्रणाली' },
  'nav.track': { EN: 'Track', HI: 'ट्रैक' },
  'nav.login': { EN: 'Sign In', HI: 'लॉग इन' },
  'charter.text': {
    EN: 'Responsible AI Charter: A citizen report is an observation. An AI-generated incident is an analytical interpretation subject to human verification.',
    HI: 'उत्तरदायी ए.आई. चार्टर: नागरिक रिपोर्ट एक अवलोकन है। ए.आई. द्वारा निर्मित घटना एक विश्लेषणात्मक व्याख्या है जो मानव सत्यापन के अधीन है।',
  },
};

export const ROLE_LABELS: Record<UserRole, { EN: string; HI: string }> = {
  citizen: { EN: 'Citizen', HI: 'नागरिक' },
  officer: { EN: 'Field Officer', HI: 'फील्ड अधिकारी' },
  dept_officer: { EN: 'Department Desk Officer', HI: 'विभागीय अधिकारी' },
  analyst: { EN: 'Data & AI Analyst', HI: 'डेटा एवं एआई विश्लेषक' },
  authority: { EN: 'Authority Director', HI: 'प्राधिकरण निदेशक' },
  admin: { EN: 'Super Administrator', HI: 'मुख्य प्रशासक' },
};

interface LanguageContextValue {
  lang: AppLanguage;
  setLang: (l: AppLanguage) => void;
  toggleLang: () => void;
  t: (key: string) => string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLang] = useState<AppLanguage>('EN');
  const toggleLang = () => setLang((prev) => (prev === 'EN' ? 'HI' : 'EN'));
  const t = (key: string) => TRANSLATIONS[key]?.[lang] ?? key;
  return (
    <LanguageContext.Provider value={{ lang, setLang, toggleLang, t }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error('useLanguage must be used inside LanguageProvider');
  return ctx;
}
