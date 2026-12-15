import React, { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  BarChart3,
  Bell,
  Bot,
  Building2,
  ClipboardCheck,
  Compass,
  Cpu,
  Database,
  FilePlus2,
  FileText,
  Globe,
  History,
  LayoutDashboard,
  LogOut,
  Map as MapIcon,
  Menu,
  Settings,
  Shield,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ROLE_LABELS, useLanguage } from '../context/LanguageContext';

export function PublicLayout() {
  const { user, logout } = useAuth();
  const { lang, toggleLang, t } = useLanguage();
  const [mobileMenu, setMobileMenu] = useState(false);

  const portalPath = user?.role === 'citizen' ? '/citizen/dashboard' : '/operations';

  return (
    <div className="min-h-screen flex flex-col bg-surface">
      <header className="sticky top-0 z-30 border-b border-line bg-white/90 shadow-header backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <Link to="/" className="flex items-center gap-3">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-navy-800 to-navy-950 text-white text-xs font-extrabold tracking-wide shadow-card ring-1 ring-navy-950/10">
              SC
            </span>
            <div className="leading-tight">
              <div className="text-[15px] font-bold tracking-tight text-navy-950">SCIP</div>
              <div className="text-[11px] text-slate-brand hidden sm:block">{t('brand.subtitle')}</div>
            </div>
          </Link>

          <nav className="hidden md:flex items-center gap-6 text-sm">
            {[
              { to: '/', label: t('nav.home') },
              { to: '/about', label: t('nav.about') },
              { to: '/how-it-works', label: t('nav.how') },
              { to: '/track', label: t('nav.track') },
            ].map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  `rounded-full px-3 py-1.5 font-semibold transition-colors ${isActive ? 'bg-teal-brand/10 text-teal-brand-dark' : 'text-slate-brand hover:bg-slate-50 hover:text-navy-950'}`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleLang}
              className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-3 py-1.5 text-xs font-semibold text-navy-950 shadow-card transition hover:border-slate-300 hover:bg-slate-50"
            >
              <Globe className="w-3.5 h-3.5 text-teal-brand-dark" />
              {lang === 'EN' ? 'हिन्दी' : 'EN'}
            </button>

            {user ? (
              <div className="hidden sm:flex items-center gap-2">
                <Link
                  to={portalPath}
                  className="rounded-full bg-gradient-to-b from-navy-800 to-navy-950 px-4 py-2 text-xs font-semibold text-white shadow-card transition hover:from-navy-700 hover:to-navy-900 active:translate-y-px"
                >
                  Open Portal
                </Link>
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="rounded-full border border-line bg-white px-3.5 py-2 text-xs font-semibold text-slate-brand shadow-card transition hover:border-slate-300 hover:bg-slate-50 hover:text-navy-950"
                >
                  Sign Out
                </button>
              </div>
            ) : (
              <div className="hidden sm:flex items-center gap-2">
                <Link
                  to="/login"
                  className="rounded-full border border-line bg-white px-4 py-2 text-xs font-semibold text-navy-950 shadow-card transition hover:border-slate-300 hover:bg-slate-50"
                >
                  {t('nav.login')}
                </Link>
                <Link
                  to="/register"
                  className="rounded-full bg-gradient-to-b from-teal-brand to-teal-brand-dark px-4 py-2 text-xs font-semibold text-white shadow-card transition hover:brightness-105 active:translate-y-px"
                >
                  Register
                </Link>
              </div>
            )}

            <button
              type="button"
              aria-label="Toggle Menu"
              onClick={() => setMobileMenu((v) => !v)}
              className="md:hidden inline-flex h-9 w-9 items-center justify-center rounded-full border border-line bg-white text-navy-950 shadow-card transition hover:bg-slate-50"
            >
              {mobileMenu ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {mobileMenu && (
          <div className="md:hidden border-t border-line bg-white px-4 py-3 space-y-1 text-sm shadow-header">
            <Link to="/" onClick={() => setMobileMenu(false)} className="block rounded-lg px-3 py-2 font-medium text-navy-950 transition hover:bg-slate-50">
              {t('nav.home')}
            </Link>
            <Link to="/about" onClick={() => setMobileMenu(false)} className="block rounded-lg px-3 py-2 font-medium text-slate-brand transition hover:bg-slate-50 hover:text-navy-950">
              {t('nav.about')}
            </Link>
            <Link to="/how-it-works" onClick={() => setMobileMenu(false)} className="block rounded-lg px-3 py-2 font-medium text-slate-brand transition hover:bg-slate-50 hover:text-navy-950">
              {t('nav.how')}
            </Link>
            <Link to="/track" onClick={() => setMobileMenu(false)} className="block rounded-lg px-3 py-2 font-medium text-slate-brand transition hover:bg-slate-50 hover:text-navy-950">
              {t('nav.track')}
            </Link>
            <div className="pt-3 mt-1 border-t border-line flex gap-2">
              {user ? (
                <Link
                  to={portalPath}
                  onClick={() => setMobileMenu(false)}
                  className="flex-1 text-center rounded-xl bg-gradient-to-b from-navy-800 to-navy-950 px-3 py-2.5 text-xs font-semibold text-white shadow-card"
                >
                  Open Portal
                </Link>
              ) : (
                <>
                  <Link
                    to="/login"
                    onClick={() => setMobileMenu(false)}
                    className="flex-1 text-center rounded-xl border border-line bg-white px-3 py-2.5 text-xs font-semibold text-navy-950 shadow-card"
                  >
                    Sign In
                  </Link>
                  <Link
                    to="/register"
                    onClick={() => setMobileMenu(false)}
                    className="flex-1 text-center rounded-xl bg-gradient-to-b from-teal-brand to-teal-brand-dark px-3 py-2.5 text-xs font-semibold text-white shadow-card"
                  >
                    Register
                  </Link>
                </>
              )}
            </div>
          </div>
        )}
      </header>

      <main className="flex-1">
        <Outlet />
      </main>

      <footer className="border-t border-line bg-white">
        <div className="h-1 bg-gradient-to-r from-navy-950 via-teal-brand to-navy-950" aria-hidden="true" />
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-slate-brand">
          <div>
            <div className="font-bold text-navy-950">SCIP — Smart Community Intelligence Platform</div>
            <p className="mt-1">Civic incident intelligence with mandatory human oversight • Helpline 1912</p>
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-2 font-medium">
            <Link to="/about" className="transition hover:text-teal-brand-dark">About</Link>
            <Link to="/how-it-works" className="transition hover:text-teal-brand-dark">How It Works</Link>
            <Link to="/track" className="transition hover:text-teal-brand-dark">Track Report</Link>
            <Link to="/login" className="transition hover:text-teal-brand-dark">Portal Sign In</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}

interface SidebarNavItem {
  to: string;
  label: string;
  icon: React.ReactNode;
}

export function PortalShell() {
  const { user, logout } = useAuth();
  const { lang, toggleLang } = useLanguage();
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  if (!user) return null;

  const isCitizen = user.role === 'citizen';
  const isAdmin = user.role === 'admin';
  const canSeeGeoAndAnalytics = user.role !== 'citizen';
  const userInitials = user.name.trim().split(/\s+/).slice(0, 2).map((part) => part.charAt(0).toUpperCase()).join('') || 'SC';

  const citizenLinks: SidebarNavItem[] = [
    { to: '/citizen/dashboard', label: 'Dashboard', icon: <LayoutDashboard className="w-4 h-4" /> },
    { to: '/citizen/report/new', label: 'Report an Issue', icon: <FilePlus2 className="w-4 h-4" /> },
    { to: '/citizen/reports', label: 'My Reports', icon: <FileText className="w-4 h-4" /> },
    { to: '/assistant', label: 'SCIP Assistant', icon: <Bot className="w-4 h-4" /> },
    { to: '/citizen/notifications', label: 'Notifications', icon: <Bell className="w-4 h-4" /> },
    { to: '/citizen/profile', label: 'Profile', icon: <Users className="w-4 h-4" /> },
  ];

  const opsLinks: SidebarNavItem[] = [
    { to: '/operations', label: 'Overview', icon: <LayoutDashboard className="w-4 h-4" /> },
    { to: '/operations/incidents', label: 'Incidents', icon: <Shield className="w-4 h-4" /> },
    { to: '/operations/assignments', label: 'Inspections & Desk', icon: <ClipboardCheck className="w-4 h-4" /> },
    ...(canSeeGeoAndAnalytics
      ? [
          { to: '/operations/analytics', label: 'Analytics & AI', icon: <BarChart3 className="w-4 h-4" /> },
          { to: '/operations/geo-intelligence', label: 'Geo Intelligence', icon: <MapIcon className="w-4 h-4" /> },
          { to: '/operations/decision-support', label: 'Decision Support', icon: <Cpu className="w-4 h-4" /> },
          { to: '/assistant', label: 'SCIP Assistant', icon: <Bot className="w-4 h-4" /> },
        ]
      : []),
    { to: '/citizen/report/new', label: 'Submit Report', icon: <FilePlus2 className="w-4 h-4" /> },
    { to: '/citizen/notifications', label: 'Notifications', icon: <Bell className="w-4 h-4" /> },
    { to: '/citizen/profile', label: 'Profile', icon: <Users className="w-4 h-4" /> },
  ];

  const adminLinks: SidebarNavItem[] = isAdmin
    ? [
        { to: '/admin/users', label: 'Users & RBAC', icon: <Users className="w-4 h-4" /> },
        { to: '/admin/departments', label: 'Departments', icon: <Building2 className="w-4 h-4" /> },
        { to: '/admin/geography', label: 'Geography', icon: <Compass className="w-4 h-4" /> },
        { to: '/admin/data-sources', label: 'Data Sources', icon: <Database className="w-4 h-4" /> },
        { to: '/admin/audit-logs', label: 'Audit Logs', icon: <History className="w-4 h-4" /> },
        { to: '/admin/settings', label: 'Settings', icon: <Settings className="w-4 h-4" /> },
      ]
    : [];

  const primaryLinks = isCitizen ? citizenLinks : opsLinks;

  const renderLinks = (items: SidebarNavItem[]) =>
    items.map((item) => (
      <NavLink
        key={item.to}
        to={item.to}
        end={item.to === '/operations'}
        onClick={() => setSidebarOpen(false)}
        className={({ isActive }) =>
          `relative flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-[13px] font-semibold transition-all duration-150 ${
            isActive
              ? 'bg-gradient-to-b from-navy-800 to-navy-950 text-white shadow-card before:absolute before:inset-y-2 before:left-0 before:w-1 before:rounded-full before:bg-teal-brand'
              : 'text-slate-brand hover:bg-surface hover:text-navy-950'
          }`
        }
      >
        {item.icon}
        <span>{item.label}</span>
      </NavLink>
    ));

  return (
    <div className="min-h-screen flex flex-col bg-surface">
      <header className="sticky top-0 z-30 h-16 border-b border-line bg-white/90 px-4 sm:px-5 flex items-center justify-between shadow-header backdrop-blur-md">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            aria-label="Open navigation"
            onClick={() => setSidebarOpen((v) => !v)}
            className="lg:hidden inline-flex h-9 w-9 items-center justify-center rounded-full border border-line bg-white text-navy-950 shadow-card transition hover:bg-surface"
          >
            <Menu className="w-4 h-4" />
          </button>
          <Link to="/" className="flex items-center gap-3 min-w-0">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-navy-800 to-navy-950 text-white text-xs font-extrabold tracking-wide shadow-card ring-1 ring-navy-950/10">
              SC
            </span>
            <span className="truncate text-[15px] font-bold tracking-tight text-navy-950">SCIP Portal</span>
          </Link>
        </div>

        <div className="flex items-center gap-2.5 sm:gap-3">
          <button
            type="button"
            onClick={toggleLang}
            className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-3 py-1.5 text-xs font-semibold text-navy-950 shadow-card transition hover:border-slate-300 hover:bg-surface"
          >
            <Globe className="w-3.5 h-3.5 text-teal-brand-dark" />
            {lang === 'EN' ? 'हिन्दी' : 'EN'}
          </button>
          <div className="hidden sm:flex items-center gap-2.5">
            <span aria-hidden="true" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-teal-brand/12 text-xs font-bold text-teal-brand-dark ring-1 ring-teal-brand/25">
              {userInitials}
            </span>
            <div className="text-right leading-tight">
              <div className="max-w-[10rem] truncate text-xs font-bold text-navy-950">{user.name}</div>
              <div className="text-[11px] font-medium text-slate-brand">{ROLE_LABELS[user.role][lang]}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              void logout().then(() => navigate('/login'));
            }}
            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3 py-2 text-xs font-semibold text-slate-brand shadow-card transition hover:border-slate-300 hover:bg-surface hover:text-navy-950"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Sign Out</span>
          </button>
        </div>
      </header>

      <div className="flex-1 flex">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:block w-64 shrink-0">
          <div className="sticky top-16 h-[calc(100vh-4rem)] overflow-y-auto border-r border-line bg-white p-4">
            <div className="space-y-1.5">
              <div className="px-3.5 pb-1.5 text-[11px] font-bold uppercase tracking-[0.12em] text-slate-400">
                {isCitizen ? 'Citizen Services' : 'Operations'}
              </div>
              {renderLinks(primaryLinks)}
            </div>
            {adminLinks.length > 0 && (
              <div className="space-y-1.5 pt-4 mt-4 border-t border-line">
                <div className="px-3.5 pb-1.5 text-[11px] font-bold uppercase tracking-[0.12em] text-slate-400">
                  Administration
                </div>
                {renderLinks(adminLinks)}
              </div>
            )}
          </div>
        </aside>

        {/* Tablet/Mobile Slide-Over Drawer */}
        {sidebarOpen && (
          <div className="fixed inset-0 z-40 lg:hidden flex" role="dialog" aria-modal="true" aria-label="Navigation">
            <div className="w-72 max-w-[85vw] bg-white h-full border-r border-line p-4 space-y-4 overflow-y-auto shadow-lift">
              <div className="flex items-center justify-between px-2 pb-2">
                <span className="text-xs font-bold uppercase tracking-[0.12em] text-slate-brand">Navigation</span>
                <button type="button" aria-label="Close navigation" onClick={() => setSidebarOpen(false)} className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-line text-slate-brand transition hover:bg-surface hover:text-navy-950">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="space-y-1.5">{renderLinks(primaryLinks)}</div>
              {adminLinks.length > 0 && (
                <div className="space-y-1.5 pt-3 border-t border-line">
                  <div className="px-3.5 pb-1 text-[11px] font-bold uppercase tracking-[0.12em] text-slate-400">Admin</div>
                  {renderLinks(adminLinks)}
                </div>
              )}
            </div>
            <div className="flex-1 bg-navy-950/35 backdrop-blur-[2px]" onClick={() => setSidebarOpen(false)} />
          </div>
        )}

        <main className="flex-1 min-w-0 px-4 py-5 sm:px-6 sm:py-7 pb-24 lg:pb-10">
          <div className="mx-auto w-full max-w-[80rem]">
            <Outlet />
          </div>
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav aria-label="Primary" className="lg:hidden fixed bottom-0 inset-x-0 z-20 border-t border-line bg-white/95 shadow-header backdrop-blur-md flex justify-around px-1 py-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))]">
        {primaryLinks.slice(0, 4).map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === '/operations'}
            className={({ isActive }) =>
              `relative flex flex-1 flex-col items-center gap-1 rounded-xl px-2 py-1.5 text-[10px] font-bold transition-colors ${
                isActive ? 'bg-teal-brand/10 text-teal-brand-dark' : 'text-slate-brand hover:text-navy-950'
              }`
            }
          >
            {item.icon}
            <span className="truncate max-w-[72px]">{item.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
