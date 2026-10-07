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
const VaultsPage = lazy(() => import('@/pages/VaultsPage'));
const SchedulesPage = lazy(() => import('@/pages/SchedulesPage'));
const QueuesPage = lazy(() => import('@/pages/QueuesPage'));
const GlobalValuesPage = lazy(() => import('@/pages/GlobalValuesPage'));
const TriggersPage = lazy(() => import('@/pages/TriggersPage'));
const CommandReferencePage = lazy(() => import('@/pages/CommandReferencePage'));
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
                <RequireAuth roles={['Admin', 'Developer', 'Runner']}>
                  <ExecutionHistoryPage />
                </RequireAuth>
              }
            />
            <Route
              path="/executions/:id"
              element={
                <RequireAuth roles={['Admin', 'Developer', 'Runner']}>
                  <ExecutionDetailPage />
                </RequireAuth>
              }
            />
            <Route
              path="/selector-health"
              element={
                <RequireAuth roles={['Admin', 'Developer']}>
                  <SelectorHealthPage />
                </RequireAuth>
              }
            />
            <Route
              path="/schedules"
              element={
                <RequireAuth roles={['Admin', 'Developer']}>
                  <SchedulesPage />
                </RequireAuth>
              }
            />
            <Route
              path="/help/commands"
              element={
                <RequireAuth roles={['Admin', 'Developer', 'Runner']}>
                  <CommandReferencePage />
                </RequireAuth>
              }
            />
            <Route
              path="/queues"
              element={
                <RequireAuth roles={['Admin', 'Developer', 'Runner']}>
                  <QueuesPage />
                </RequireAuth>
              }
            />
            <Route
              path="/triggers"
              element={
                <RequireAuth roles={['Admin', 'Developer']}>
                  <TriggersPage />
                </RequireAuth>
              }
            />
            <Route
              path="/global-values"
              element={
                <RequireAuth roles={['Admin', 'Developer']}>
                  <GlobalValuesPage />
                </RequireAuth>
              }
            />
            <Route
              path="/vaults"
              element={
                <RequireAuth roles={['Admin', 'Developer', 'Runner']}>
                  <VaultsPage />
                </RequireAuth>
              }
            />
            <Route
              path="/tasks"
              element={
                <RequireAuth roles={['Admin', 'Developer']}>
                  <TaskListPage />
                </RequireAuth>
              }
            />
            <Route
              path="/tasks/:id"
              element={
                <RequireAuth roles={['Admin', 'Developer']}>
                  <TaskEditorPage />
                </RequireAuth>
              }
            />
            <Route
              path="/admin/users"
              element={
                <RequireAuth roles={['Admin']}>
                  <UsersPage />
                </RequireAuth>
              }
            />
            <Route
              path="/admin/roles"
              element={
                <RequireAuth roles={['Admin']}>
                  <RolesPage />
                </RequireAuth>
              }
            />
            <Route
              path="/admin/agents"
              element={
                <RequireAuth roles={['Admin']}>
                  <AgentsPage />
                </RequireAuth>
              }
            />
            <Route
              path="/admin/settings"
              element={
                <RequireAuth roles={['Admin']}>
                  <SettingsPage />
                </RequireAuth>
              }
            />
            <Route
              path="/admin/performance"
              element={
                <RequireAuth roles={['Admin']}>
                  <PerformancePage />
                </RequireAuth>
              }
            />
            <Route
              path="/admin/audit"
              element={
                <RequireAuth roles={['Admin']}>
                  <AuditLogPage />
                </RequireAuth>
              }
            />
            <Route
              path="/admin/health"
              element={
                <RequireAuth roles={['Admin']}>
                  <SystemHealthPage />
                </RequireAuth>
              }
            />
          </Route>
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
