import { lazy, Suspense, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Spin } from 'antd';
import type { SetupStatus } from '@task1/shared';
import { AppLayout } from '@/components/Common/AppLayout';
import { RequireAuth } from '@/components/Common/RequireAuth';
import LoginPage from '@/pages/LoginPage';
import { authService } from '@/services/authService';
import { setupService } from '@/services/setupService';
import { useAuthStore } from '@/store/authStore';

const SetupPage = lazy(() => import('@/pages/SetupPage'));

const DashboardPage = lazy(() => import('@/pages/DashboardPage'));
const InboxPage = lazy(() => import('@/pages/InboxPage'));
const UsersPage = lazy(() => import('@/pages/UsersPage'));
const RolesPage = lazy(() => import('@/pages/admin/RolesPage'));
const AgentsPage = lazy(() => import('@/pages/admin/AgentsPage'));
const SettingsPage = lazy(() => import('@/pages/admin/SettingsPage'));
const AuditLogPage = lazy(() => import('@/pages/admin/AuditLogPage'));
const PerformancePage = lazy(() => import('@/pages/admin/PerformancePage'));
const SystemHealthPage = lazy(() => import('@/pages/admin/SystemHealthPage'));
const LicensesPage = lazy(() => import('@/pages/admin/LicensesPage'));
const VaultsPage = lazy(() => import('@/pages/VaultsPage'));
const SchedulesPage = lazy(() => import('@/pages/SchedulesPage'));
const QueuesPage = lazy(() => import('@/pages/QueuesPage'));
const GlobalValuesPage = lazy(() => import('@/pages/GlobalValuesPage'));
const TriggersPage = lazy(() => import('@/pages/TriggersPage'));
const ExecutionHistoryPage = lazy(() => import('@/pages/ExecutionHistoryPage'));
const ExecutionDetailPage = lazy(() => import('@/pages/ExecutionDetailPage'));
const SelectorHealthPage = lazy(() => import('@/pages/SelectorHealthPage'));
const TaskListPage = lazy(() => import('@/pages/TaskListPage'));
const TaskEditorPage = lazy(() => import('@/pages/TaskEditorPage'));

function FullScreenSpinner() {
  return (
    <div className="flex h-full items-center justify-center">
      <Spin size="large" />
    </div>
  );
}

export default function App() {
  const status = useAuthStore((state) => state.status);
  const [setup, setSetup] = useState<SetupStatus | null>(null);

  // A fresh installation shows the setup wizard; otherwise restore the session from the refresh cookie.
  useEffect(() => {
    void setupService.status().then((result) => {
      setSetup(result);
      if (!result.setupRequired) void authService.restoreSession();
    });
  }, []);

  if (setup === null) return <FullScreenSpinner />;
  if (setup.setupRequired) {
    return (
      <Suspense fallback={<FullScreenSpinner />}>
        <SetupPage fromThisMachine={setup.fromThisMachine} preparedDatabase={setup.preparedDatabase ?? null} />
      </Suspense>
    );
  }
  if (status === 'unknown') return <FullScreenSpinner />;

  return (
    <BrowserRouter>
      <Suspense fallback={<FullScreenSpinner />}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route
            element={
              <RequireAuth>
                <AppLayout />
              </RequireAuth>
            }
          >
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/inbox" element={<InboxPage />} />
            <Route
              path="/executions"
              element={
                <RequireAuth permissions={['tasks.run', 'executions.viewAll']}>
                  <ExecutionHistoryPage />
                </RequireAuth>
              }
            />
            <Route
              path="/executions/:id"
              element={
                <RequireAuth permissions={['tasks.run', 'executions.viewAll']}>
                  <ExecutionDetailPage />
                </RequireAuth>
              }
            />
            <Route
              path="/selector-health"
              element={
                <RequireAuth permissions={['tasks.edit']}>
                  <SelectorHealthPage />
                </RequireAuth>
              }
            />
            <Route
              path="/schedules"
              element={
                <RequireAuth permissions={['schedules.manage']}>
                  <SchedulesPage />
                </RequireAuth>
              }
            />
            <Route
              path="/queues"
              element={
                <RequireAuth permissions={['tasks.run', 'queues.manage']}>
                  <QueuesPage />
                </RequireAuth>
              }
            />
            <Route
              path="/triggers"
              element={
                <RequireAuth permissions={['triggers.manage']}>
                  <TriggersPage />
                </RequireAuth>
              }
            />
            <Route
              path="/global-values"
              element={
                <RequireAuth permissions={['globals.manage']}>
                  <GlobalValuesPage />
                </RequireAuth>
              }
            />
            <Route
              path="/vaults"
              element={
                <RequireAuth permissions={['tasks.run', 'vaults.readAll', 'vaults.manage']}>
                  <VaultsPage />
                </RequireAuth>
              }
            />
            <Route
              path="/tasks"
              element={
                <RequireAuth permissions={['tasks.edit']}>
                  <TaskListPage />
                </RequireAuth>
              }
            />
            <Route
              path="/tasks/:id"
              element={
                <RequireAuth permissions={['tasks.edit']}>
                  <TaskEditorPage />
                </RequireAuth>
              }
            />
            <Route
              path="/admin/users"
              element={
                <RequireAuth permissions={['users.manage']}>
                  <UsersPage />
                </RequireAuth>
              }
            />
            <Route
              path="/admin/roles"
              element={
                <RequireAuth permissions={['users.manage']}>
                  <RolesPage />
                </RequireAuth>
              }
            />
            <Route
              path="/admin/agents"
              element={
                <RequireAuth permissions={['agents.manage']}>
                  <AgentsPage />
                </RequireAuth>
              }
            />
            <Route
              path="/admin/settings"
              element={
                <RequireAuth permissions={['settings.manage']}>
                  <SettingsPage />
                </RequireAuth>
              }
            />
            <Route
              path="/admin/performance"
              element={
                <RequireAuth permissions={['performance.view']}>
                  <PerformancePage />
                </RequireAuth>
              }
            />
            <Route
              path="/admin/audit"
              element={
                <RequireAuth permissions={['audit.view']}>
                  <AuditLogPage />
                </RequireAuth>
              }
            />
            <Route
              path="/admin/health"
              element={
                <RequireAuth permissions={['system.view']}>
                  <SystemHealthPage />
                </RequireAuth>
              }
            />
            {/* Members of the Admin role only: the page checks it (a role, not a permission). */}
            <Route path="/admin/licenses" element={<LicensesPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
