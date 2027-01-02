import React from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './lib/auth.jsx';
import { Layout } from './components/Layout.jsx';
import { AccessDenied } from './components/PermissionGate.jsx';
import { LoadingState } from './components/ui.jsx';

import { LoginPage } from './pages/LoginPage.jsx';
import { CareersPage } from './pages/CareersPage.jsx';
import { DashboardPage } from './pages/DashboardPage.jsx';
import { EmployeesPage } from './pages/EmployeesPage.jsx';
import { OrganizationPage } from './pages/OrganizationPage.jsx';
import { PoliciesPage } from './pages/PoliciesPage.jsx';
import { ShiftsPage } from './pages/ShiftsPage.jsx';
import { AttendancePage } from './pages/AttendancePage.jsx';
import { OvertimePage } from './pages/OvertimePage.jsx';
import { LeavesPage } from './pages/LeavesPage.jsx';
import { RecruitmentPage } from './pages/RecruitmentPage.jsx';
import { OnboardingPage } from './pages/OnboardingPage.jsx';
import { OffboardingPage } from './pages/OffboardingPage.jsx';
import { AssetsPage } from './pages/AssetsPage.jsx';
import { PayrollPage } from './pages/PayrollPage.jsx';
import { FinancePage } from './pages/FinancePage.jsx';
import { AccessControlPage } from './pages/AccessControlPage.jsx';
import { ProfilePage } from './pages/ProfilePage.jsx';

function ProtectedRoute({ permission, anyOf, children }) {
  const { user, loading, hasPermission, hasAnyPermission } = useAuth();
  if (loading) return <LoadingState label="Restoring session..." />;
  if (!user) return <Navigate to="/login" replace />;
  if (permission && !hasPermission(permission)) return <AccessDenied />;
  if (anyOf && !hasAnyPermission(...anyOf)) return <AccessDenied />;
  return children;
}

export default function App() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <LoadingState label="Initializing Meridian HRMS..." />
      </div>
    );
  }

  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/" replace /> : <LoginPage />} />
      <Route path="/careers" element={<CareersPage />} />

      <Route
        element={
          <ProtectedRoute>
            <Layout />
          </ProtectedRoute>
        }
      >
        <Route path="/" element={<ProtectedRoute permission="dashboard:read"><DashboardPage /></ProtectedRoute>} />
        <Route path="/employees" element={<ProtectedRoute permission="employees:read"><EmployeesPage /></ProtectedRoute>} />
        <Route path="/organization" element={<ProtectedRoute permission="departments:read"><OrganizationPage /></ProtectedRoute>} />
        <Route path="/policies" element={<ProtectedRoute permission="policies:read"><PoliciesPage /></ProtectedRoute>} />
        <Route path="/shifts" element={<ProtectedRoute permission="shifts:read"><ShiftsPage /></ProtectedRoute>} />
        <Route path="/attendance" element={<ProtectedRoute anyOf={['attendance:read_own', 'attendance:read_team', 'attendance:read_all']}><AttendancePage /></ProtectedRoute>} />
        <Route path="/overtime" element={<ProtectedRoute anyOf={['attendance:read_own', 'attendance:read_team', 'attendance:read_all', 'payroll:read_all']}><OvertimePage /></ProtectedRoute>} />
        <Route path="/leaves" element={<ProtectedRoute anyOf={['leaves:read_own', 'leaves:read_team', 'leaves:read_all']}><LeavesPage /></ProtectedRoute>} />
        <Route path="/recruitment" element={<ProtectedRoute permission="recruitment:read"><RecruitmentPage /></ProtectedRoute>} />
        <Route path="/onboarding" element={<ProtectedRoute anyOf={['onboarding:read_own', 'onboarding:read']}><OnboardingPage /></ProtectedRoute>} />
        <Route path="/assets" element={<ProtectedRoute anyOf={['assets:read_own', 'assets:read_all', 'assets:manage']}><AssetsPage /></ProtectedRoute>} />
        <Route path="/offboarding" element={<ProtectedRoute permission="offboarding:read"><OffboardingPage /></ProtectedRoute>} />
        <Route path="/payroll" element={<ProtectedRoute anyOf={['payroll:read_own', 'payroll:read_all']}><PayrollPage /></ProtectedRoute>} />
        <Route path="/finance" element={<ProtectedRoute anyOf={['payroll:read_own', 'payroll:read_all', 'payroll:manage']}><FinancePage /></ProtectedRoute>} />
        <Route path="/access" element={<ProtectedRoute anyOf={['roles:read', 'audit:read']}><AccessControlPage /></ProtectedRoute>} />
        <Route path="/profile" element={<ProfilePage />} />
      </Route>

      <Route path="*" element={<Navigate to={user ? '/' : '/login'} replace />} />
    </Routes>
  );
}
