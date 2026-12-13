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
    <div className="min-h-screen flex flex-col bg-[#FAFBFD]">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <Link to="/" className="flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-[#0F2537] text-white text-xs font-bold">
              SC
            </span>
            <div className="leading-tight">
              <div className="text-sm font-semibold text-[#0F2537]">SCIP</div>
              <div className="text-[11px] text-slate-500 hidden sm:block">{t('brand.subtitle')}</div>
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
                  `font-medium transition-colors ${isActive ? 'text-[#0F766E]' : 'text-slate-600 hover:text-[#0F2537]'}`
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
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Globe className="w-3.5 h-3.5" />
              {lang === 'EN' ? 'हिन्दी' : 'EN'}
            </button>

            {user ? (
              <div className="hidden sm:flex items-center gap-2">
                <Link
                  to={portalPath}
                  className="rounded-md bg-[#0F2537] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1A3954]"
                >
                  Open Portal
                </Link>
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  Sign Out
                </button>
              </div>
            ) : (
              <div className="hidden sm:flex items-center gap-2">
                <Link
                  to="/login"
                  className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  {t('nav.login')}
                </Link>
                <Link
                  to="/register"
                  className="rounded-md bg-[#0F766E] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0D655E]"
                >
                  Register
                </Link>
              </div>
            )}

            <button
              type="button"
              aria-label="Toggle Menu"
              onClick={() => setMobileMenu((v) => !v)}
              className="md:hidden p-2 rounded-md border border-slate-200 text-slate-700"
            >
              {mobileMenu ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {mobileMenu && (
          <div className="md:hidden border-t border-slate-200 bg-white px-4 py-3 space-y-2 text-sm">
            <Link to="/" onClick={() => setMobileMenu(false)} className="block py-1.5 text-slate-700">
              {t('nav.home')}
            </Link>
            <Link to="/about" onClick={() => setMobileMenu(false)} className="block py-1.5 text-slate-700">
              {t('nav.about')}
            </Link>
            <Link to="/how-it-works" onClick={() => setMobileMenu(false)} className="block py-1.5 text-slate-700">
              {t('nav.how')}
            </Link>
            <Link to="/track" onClick={() => setMobileMenu(false)} className="block py-1.5 text-slate-700">
              {t('nav.track')}
            </Link>
            <div className="pt-2 border-t border-slate-100 flex gap-2">
              {user ? (
                <Link
                  to={portalPath}
                  onClick={() => setMobileMenu(false)}
                  className="flex-1 text-center rounded-md bg-[#0F2537] px-3 py-2 text-xs font-medium text-white"
                >
                  Open Portal
                </Link>
              ) : (
                <>
                  <Link
                    to="/login"
                    onClick={() => setMobileMenu(false)}
                    className="flex-1 text-center rounded-md border border-slate-200 px-3 py-2 text-xs font-medium"
                  >
                    Sign In
                  </Link>
                  <Link
                    to="/register"
                    onClick={() => setMobileMenu(false)}
                    className="flex-1 text-center rounded-md bg-[#0F766E] px-3 py-2 text-xs font-medium text-white"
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

      <footer className="border-t border-slate-200 bg-white">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-slate-500">
          <div>
            <div className="font-semibold text-[#0F2537]">SCIP — Smart Community Intelligence Platform</div>
            <p className="mt-1">Civic incident intelligence with mandatory human oversight • Helpline 1912</p>
          </div>
          <div className="flex flex-wrap gap-4">
            <Link to="/about" className="hover:text-[#0F2537]">About</Link>
            <Link to="/how-it-works" className="hover:text-[#0F2537]">How It Works</Link>
            <Link to="/track" className="hover:text-[#0F2537]">Track Report</Link>
            <Link to="/login" className="hover:text-[#0F2537]">Portal Sign In</Link>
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
          `flex items-center gap-2.5 rounded-md px-3 py-2 text-xs font-medium transition-colors ${
            isActive
              ? 'bg-[#0F2537] text-white'
              : 'text-slate-600 hover:bg-slate-100 hover:text-[#0F2537]'
          }`
        }
      >
        {item.icon}
        <span>{item.label}</span>
      </NavLink>
    ));

  return (
    <div className="min-h-screen flex flex-col bg-[#FAFBFD]">
      <header className="sticky top-0 z-30 h-14 border-b border-slate-200 bg-white px-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button
            type="button"
            aria-label="Open navigation"
            onClick={() => setSidebarOpen((v) => !v)}
            className="lg:hidden p-1.5 rounded-md border border-slate-200 text-slate-700"
          >
            <Menu className="w-4 h-4" />
          </button>
          <Link to="/" className="flex items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded bg-[#0F2537] text-white text-xs font-bold">
              SC
            </span>
            <span className="text-sm font-semibold text-[#0F2537]">SCIP Portal</span>
          </Link>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={toggleLang}
            className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            {lang === 'EN' ? 'हिन्दी' : 'EN'}
          </button>
          <div className="hidden sm:block text-right leading-tight">
            <div className="text-xs font-medium text-[#0F2537]">{user.name}</div>
            <div className="text-[11px] text-slate-500">{ROLE_LABELS[user.role][lang]}</div>
          </div>
          <button
            type="button"
            onClick={() => {
              void logout().then(() => navigate('/login'));
            }}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Sign Out</span>
          </button>
        </div>
      </header>

      <div className="flex-1 flex">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex w-60 shrink-0 flex-col border-r border-slate-200 bg-white p-3 space-y-4">
          <div className="space-y-1">
            <div className="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {isCitizen ? 'Citizen Services' : 'Operations'}
            </div>
            {renderLinks(primaryLinks)}
          </div>
          {adminLinks.length > 0 && (
            <div className="space-y-1 pt-2 border-t border-slate-200">
              <div className="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Administration
              </div>
              {renderLinks(adminLinks)}
            </div>
          )}
        </aside>

        {/* Tablet/Mobile Slide-Over Drawer */}
        {sidebarOpen && (
          <div className="fixed inset-0 z-40 lg:hidden flex">
            <div className="w-64 bg-white h-full border-r border-slate-200 p-3 space-y-4 overflow-y-auto">
              <div className="flex items-center justify-between px-2">
                <span className="text-xs font-semibold text-slate-500">Navigation</span>
                <button type="button" onClick={() => setSidebarOpen(false)} className="p-1 text-slate-500">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="space-y-1">{renderLinks(primaryLinks)}</div>
              {adminLinks.length > 0 && (
                <div className="space-y-1 pt-2 border-t border-slate-200">
                  <div className="px-3 text-[11px] font-semibold uppercase text-slate-400">Admin</div>
                  {renderLinks(adminLinks)}
                </div>
              )}
            </div>
            <div className="flex-1 bg-slate-900/25" onClick={() => setSidebarOpen(false)} />
          </div>
        )}

        <main className="flex-1 min-w-0 p-4 sm:p-6 pb-20 lg:pb-8">
          <div className="max-w-6xl mx-auto">
            <Outlet />
          </div>
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-20 border-t border-slate-200 bg-white flex justify-around py-1.5">
        {primaryLinks.slice(0, 4).map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === '/operations'}
            className={({ isActive }) =>
              `flex flex-col items-center gap-0.5 px-2 py-1 text-[10px] font-medium ${
                isActive ? 'text-[#0F766E]' : 'text-slate-500'
              }`
            }
          >
            {item.icon}
            <span className="truncate max-w-[68px]">{item.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
