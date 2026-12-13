import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LanguageProvider } from './context/LanguageContext';
import { PortalShell, PublicLayout } from './components/Layout';
import { AboutPage, HomePage, HowItWorksPage, PublicTrackPage } from './pages/PublicPages';
import { LoginPage, RegisterPage } from './pages/AuthPages';
import { CitizenDashboardPage } from './pages/CitizenDashboardPage';
import { NewReportWizardPage } from './pages/NewReportWizardPage';
import { CitizenReportsPage } from './pages/CitizenReportsPage';
import { CitizenNotificationsPage, CitizenProfilePage } from './pages/CitizenNotificationsAndProfile';
import {
  OperationsAnalyticsPage,
  OperationsAssignmentsPage,
  OperationsIncidentDetailPage,
  OperationsIncidentsPage,
  OperationsOverviewPage,
} from './pages/OperationsPages';
import { OfficerReportsQueuePage } from './pages/OfficerReportsQueuePage';
import { AssistantPage } from './pages/AssistantPage';
import { DecisionSupportPage, GeoIntelligencePage } from './pages/OperationsIntelligencePages';
import {
  AdminAuditLogsPage,
  AdminDataSourcesPage,
  AdminDepartmentsPage,
  AdminGeographyPage,
  AdminSettingsPage,
  AdminUsersPage,
} from './pages/AdminPages';
import type { UserRole } from './types';

function RequireAuth({ children }: { children: React.ReactElement }) {
  const { user, loading } = useAuth();
  if (loading) {
    return <div className="min-h-screen flex items-center justify-center text-sm text-slate-500">Initializing SCIP session…</div>;
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  return children;
}

function RequireRole({ allowed, children }: { allowed: UserRole[]; children: React.ReactElement }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  if (!allowed.includes(user.role)) {
    const fallback = user.role === 'citizen' ? '/citizen/dashboard' : '/operations';
    return <Navigate to={fallback} replace />;
  }
  return children;
}

const OPS_ROLES: UserRole[] = ['officer', 'dept_officer', 'analyst', 'authority', 'admin'];

export function App() {
  return (
    <LanguageProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            {/* Public Website */}
            <Route element={<PublicLayout />}>
              <Route path="/" element={<HomePage />} />
              <Route path="/about" element={<AboutPage />} />
              <Route path="/how-it-works" element={<HowItWorksPage />} />
              <Route path="/track" element={<PublicTrackPage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/register" element={<RegisterPage />} />
            </Route>

            {/* Authenticated Portals */}
            <Route
              element={
                <RequireAuth>
                  <PortalShell />
                </RequireAuth>
              }
            >
              {/* Citizen Portal (also accessible to authenticated operators for filing/profile) */}
              <Route path="/citizen/dashboard" element={<CitizenDashboardPage />} />
              <Route path="/citizen/report/new" element={<NewReportWizardPage />} />
              <Route path="/citizen/reports" element={<CitizenReportsPage />} />
              <Route path="/citizen/notifications" element={<CitizenNotificationsPage />} />
              <Route path="/citizen/profile" element={<CitizenProfilePage />} />
              <Route path="/assistant" element={<AssistantPage />} />
              <Route path="/citizen/assistant" element={<AssistantPage />} />

              {/* Unified Operations Portal */}
              <Route
                path="/operations"
                element={
                  <RequireRole allowed={OPS_ROLES}>
                    <OperationsOverviewPage />
                  </RequireRole>
                }
              />
              <Route
                path="/operations/incidents"
                element={
                  <RequireRole allowed={OPS_ROLES}>
                    <OperationsIncidentsPage />
                  </RequireRole>
                }
              />
              <Route
                path="/operations/reports"
                element={
                  <RequireRole allowed={OPS_ROLES}>
                    <OfficerReportsQueuePage />
                  </RequireRole>
                }
              />
              <Route
                path="/operations/incidents/:id"
                element={
                  <RequireRole allowed={OPS_ROLES}>
                    <OperationsIncidentDetailPage />
                  </RequireRole>
                }
              />
              <Route
                path="/operations/assignments"
                element={
                  <RequireRole allowed={OPS_ROLES}>
                    <OperationsAssignmentsPage />
                  </RequireRole>
                }
              />
              <Route
                path="/operations/analytics"
                element={
                  <RequireRole allowed={OPS_ROLES}>
                    <OperationsAnalyticsPage />
                  </RequireRole>
                }
              />
              <Route
                path="/operations/geo-intelligence"
                element={
                  <RequireRole allowed={OPS_ROLES}>
                    <GeoIntelligencePage />
                  </RequireRole>
                }
              />
              <Route
                path="/operations/decision-support"
                element={
                  <RequireRole allowed={OPS_ROLES}>
                    <DecisionSupportPage />
                  </RequireRole>
                }
              />

              {/* System Admin Governance Routes */}
              <Route
                path="/admin/users"
                element={
                  <RequireRole allowed={['admin']}>
                    <AdminUsersPage />
                  </RequireRole>
                }
              />
              <Route
                path="/admin/departments"
                element={
                  <RequireRole allowed={['admin']}>
                    <AdminDepartmentsPage />
                  </RequireRole>
                }
              />
              <Route
                path="/admin/geography"
                element={
                  <RequireRole allowed={['admin']}>
                    <AdminGeographyPage />
                  </RequireRole>
                }
              />
              <Route
                path="/admin/data-sources"
                element={
                  <RequireRole allowed={['admin']}>
                    <AdminDataSourcesPage />
                  </RequireRole>
                }
              />
              <Route
                path="/admin/audit-logs"
                element={
                  <RequireRole allowed={['admin']}>
                    <AdminAuditLogsPage />
                  </RequireRole>
                }
              />
              <Route
                path="/admin/settings"
                element={
                  <RequireRole allowed={['admin']}>
                    <AdminSettingsPage />
                  </RequireRole>
                }
              />
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </LanguageProvider>
  );
}

export default App;
